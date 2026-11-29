import type { EngineInterface, Register, Timer } from 'claude-code'

import {
  destructiveMatch,
  isKokoroVoice,
  isYourTurn,
  parseSpoken,
  pauseAfter,
  readEvents,
  utterance,
  type SpokenPart,
} from './lib'

const KOKORO = 'http://127.0.0.1:8880'
const ALERT_VOICE = 'bm_george'

// Inert unless the session was started by `board` (BOARDROOM=1), so normal sessions are untouched.
let isBoard: boolean | undefined
let isKokoroUp = false
let lastAlertAt = 0
let playback = new AbortController()

// Hands-free listening: the mic only counts when Claude isn't working and the board has finished speaking.
let turnRunning = false
let isSpeaking = false
let converse = false
type EarsStream = ReturnType<EngineInterface['process']['spawn']>
let ears: EarsStream | undefined
let isEarsReady = false
let listeningSince: number | undefined
let heard: string[] = []
let endOfSpeech: Timer | undefined

async function boardOn($: EngineInterface): Promise<boolean> {
  isBoard ??= (await $.env.get('BOARDROOM')) === '1'
  return isBoard
}

async function checkKokoro($: EngineInterface): Promise<void> {
  const health = await $.http.fetch(`${KOKORO}/health`).catch(() => undefined)
  isKokoroUp = health?.ok === true
  if (!isKokoroUp) $.ui.toast('boardroom: Kokoro is not running, using system voices')
}

// System voice: an unknown voice falls back to the default; a total failure is shown, never silent.
async function systemSay($: EngineInterface, text: string, voice?: string): Promise<void> {
  const named = voice && !isKokoroVoice(voice) ? voice : undefined
  await $.audio
    .speak(text, named ? { voice: named } : undefined)
    .catch(() => (named ? $.audio.speak(text) : Promise.reject(new Error('no synthesizer'))))
    .catch((err: unknown) => $.ui.toast(`boardroom: speech failed (${String(err)})`))
}

type Clip = { base64: string; mime: string }

async function synthesize($: EngineInterface, part: SpokenPart): Promise<Clip | undefined> {
  const response = await $.http
    .fetch(`${KOKORO}/speak`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: part.text, voice: part.voice }),
    })
    .catch(() => undefined)
  if (!response?.ok) return undefined
  return JSON.parse(response.text) as Clip
}

// All clips are requested at once and played in order; a new prompt stops whatever is playing.
async function speakParts($: EngineInterface, parts: SpokenPart[]): Promise<void> {
  playback.abort()
  const stop = new AbortController()
  playback = stop

  isSpeaking = true
  setStatus($)
  try {
    await playParts($, parts, stop)
  } finally {
    if (playback === stop) {
      isSpeaking = false
      if (!stop.signal.aborted) void openListening($)
      else setStatus($)
    }
  }
}

async function playParts($: EngineInterface, parts: SpokenPart[], stop: AbortController): Promise<void> {
  const clips = parts.map(part =>
    isKokoroUp && part.voice !== undefined && isKokoroVoice(part.voice) ? synthesize($, part) : undefined,
  )
  for (const [i, part] of parts.entries()) {
    const clip = await clips[i]
    if (stop.signal.aborted) return
    if (clip === undefined) {
      if (clips[i] !== undefined) $.ui.toast('boardroom: Kokoro failed for one line, using the system voice')
      await systemSay($, part.text, part.voice)
      continue
    }
    await $.audio
      .play({ base64: clip.base64, mime: clip.mime }, { signal: stop.signal })
      .catch((err: unknown) => $.ui.toast(`boardroom: playback failed (${String(err)})`))
  }
}

function setStatus($: EngineInterface): void {
  const voice = isKokoroUp ? 'Kokoro' : 'system voices'
  const mode = !converse
    ? 'push-to-talk (/converse on for hands-free)'
    : turnRunning
      ? 'thinking'
      : isSpeaking
        ? 'speaking'
        : listeningSince !== undefined
          ? '🎙 listening'
          : 'starting the mic'
  $.ui.status(`boardroom (${voice}): ${mode}`)
}

function closeListening(): void {
  listeningSince = undefined
  heard = []
  endOfSpeech?.cancel()
  endOfSpeech = undefined
}

// Your turn: a soft tone, a short gap so the tone and the speech tail aren't heard, then listen.
async function openListening($: EngineInterface): Promise<void> {
  if (!converse || !isEarsReady || turnRunning || isSpeaking || listeningSince !== undefined) return setStatus($)
  await $.audio.play({ asset: 'sounds/listen.wav' }).catch(() => undefined)
  await $.clock.sleep(250)
  if (!converse || turnRunning || isSpeaking) return setStatus($)
  listeningSince = Date.now()
  heard = []
  setStatus($)
}

function submitHeard($: EngineInterface): void {
  const text = utterance(heard)
  heard = []
  if (text === undefined || listeningSince === undefined) return
  closeListening()
  turnRunning = true
  setStatus($)
  void $.prompt.submit({ text, asUser: true }).catch((err: unknown) => {
    turnRunning = false
    $.ui.toast(`boardroom: could not submit what you said (${String(err)})`)
    void openListening($)
  })
}

async function startEars($: EngineInterface): Promise<void> {
  if (ears !== undefined) return
  const path = await $.env.get('BOARDROOM_EARS')
  if (!path) {
    converse = false
    $.ui.toast('boardroom: hands-free listening is not built (run install.sh); using push-to-talk')
    return setStatus($)
  }
  const stream = $.process.spawn({ argv: [path] })
  ears = stream
  isEarsReady = false
  void readEars($, stream)
}

// The read loop leaves at the helper's next line (it ticks every second), which kills the process.
function stopEars(): void {
  ears = undefined
  isEarsReady = false
  closeListening()
}

async function readEars($: EngineInterface, stream: EarsStream): Promise<void> {
  let buffer = ''
  try {
    for await (const chunk of stream) {
      if (ears !== stream) return
      if (chunk.stream === 'stderr') {
        $.ui.log(chunk.text, { to: 'debug' })
        continue
      }
      const read = readEvents(buffer + chunk.text)
      buffer = read.rest
      for (const event of read.events) {
        if (event.event === 'ready') {
          isEarsReady = true
          void openListening($)
        } else if (event.event === 'speech_start') {
          if (isYourTurn(event.at, listeningSince)) endOfSpeech?.cancel()
        } else if (event.event === 'segment') {
          if (!isYourTurn(event.startedAt, listeningSince)) continue
          if (event.text !== '') heard.push(event.text)
          // Rearm even after a wordless stretch (a cough cancels the wait at its speech_start).
          endOfSpeech?.cancel()
          if (heard.length > 0) endOfSpeech = $.clock.after(pauseAfter(heard.join(' ')), () => submitHeard($))
        } else if (event.event === 'error') {
          $.ui.toast(`boardroom: listening failed (${event.message})`)
        }
      }
    }
  } catch (err: unknown) {
    $.ui.toast(`boardroom: listening failed (${String(err)})`)
  }
  // Ended on its own (not through /converse off): say so, fall back to push-to-talk.
  if (ears === stream) {
    ears = undefined
    isEarsReady = false
    converse = false
    closeListening()
    $.ui.toast('boardroom: listening stopped; using push-to-talk (/converse on to retry)')
    setStatus($)
  }
}

function alert($: EngineInterface, text: string): void {
  lastAlertAt = Date.now()
  void speakParts($, [{ who: 'Facilitator', voice: ALERT_VOICE, text }])
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (await boardOn($)) {
      await checkKokoro($)
      await $.command.register({
        name: 'converse',
        description: 'Boardroom hands-free listening: on, off, or toggle',
        argumentHint: '[on|off]',
        immediate: true,
      })
      converse = true
      await startEars($)
      setStatus($)
    }
    return started
  })

  on('prompt.submit', async ($, e, next) => {
    playback.abort()
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined && (await boardOn($))) {
      turnRunning = true
      closeListening()
      setStatus($)
    }
    return next(e)
  })

  on('command.run', { command: 'converse' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    converse = arg === 'on' ? true : arg === 'off' ? false : !converse
    if (converse) {
      await startEars($)
      void openListening($)
    } else {
      stopEars()
    }
    setStatus($)
    return { text: converse ? 'Hands-free listening on.' : 'Hands-free listening off. /voice push-to-talk still works.' }
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined || !(await boardOn($))) return result
    turnRunning = false
    // Esc: nothing to say, so it's your turn straight away.
    if (e.isAborted) {
      void openListening($)
      return result
    }

    const parts = parseSpoken(e.answer)
    void speakParts(
      $,
      parts.length > 0 ? parts : [{ who: 'Facilitator', voice: ALERT_VOICE, text: 'No spoken summary this time. Check the screen.' }],
    )
    return result
  })

  // Approval moments happen mid-turn, so turn.complete can't announce them.
  on('tool.call', { tool: 'ExitPlanMode' }, async ($, e, next) => {
    if (await boardOn($)) alert($, 'The plan is ready. Read it, and approve it on screen when you are happy.')
    return next(e)
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    if (await boardOn($)) alert($, 'I have a question for you on screen.')
    return next(e)
  })

  on('classic.Notification', async ($, e, next) => {
    const isFresh = Date.now() - lastAlertAt > 5000
    if (e.notification_type === 'permission_prompt' && isFresh && (await boardOn($))) {
      alert($, 'I need your approval on screen.')
    }
    return next(e)
  })

  // Hard block, not a prompt rule: a misheard "yes" can't reach these.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const blocked = (await boardOn($)) ? destructiveMatch(e.command) : undefined
    if (blocked === undefined) return next(e)
    alert($, 'I blocked a destructive command. Details are on screen.')
    return {
      deny: `boardroom: blocked "${blocked}" in a board session. Run it yourself outside the board if you really mean it.`,
    }
  }).catch(($, e, next) =>
    next.called ? next(e) : { deny: 'boardroom: the destructive-command guard failed, so the command was blocked.' },
  )
}
