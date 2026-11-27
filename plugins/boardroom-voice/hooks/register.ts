import type { EngineInterface, Register } from 'claude-code'

import { destructiveMatch, isKokoroVoice, parseSpoken, type SpokenPart } from './lib'

const KOKORO = 'http://127.0.0.1:8880'
const ALERT_VOICE = 'bm_george'

// Inert unless the session was started by `board` (BOARDROOM=1), so normal sessions are untouched.
let isBoard: boolean | undefined
let isKokoroUp = false
let lastAlertAt = 0
let playback = new AbortController()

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

function alert($: EngineInterface, text: string): void {
  lastAlertAt = Date.now()
  void speakParts($, [{ who: 'Facilitator', voice: ALERT_VOICE, text }])
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    if (await boardOn($)) {
      await checkKokoro($)
      $.ui.status(isKokoroUp ? 'boardroom: voice on (Kokoro)' : 'boardroom: voice on (system)')
    }
    return started
  })

  on('prompt.submit', async ($, e, next) => {
    playback.abort()
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId !== undefined || e.isAborted || !(await boardOn($))) return result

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
