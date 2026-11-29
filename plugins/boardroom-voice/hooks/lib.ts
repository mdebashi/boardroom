// Pure helpers for the boardroom voice mod: no `$`, so they are testable alone.

export type SpokenPart = { who: string; voice?: string; text: string }

const SPOKEN = /<spoken\b([^>]*)>([\s\S]*?)<\/spoken>/gi
const ATTR = (name: string) => new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, 'i')

// Every <spoken who="…" voice="…">…</spoken> block in reply order, made speakable.
export function parseSpoken(answer: string): SpokenPart[] {
  const parts: SpokenPart[] = []
  for (const match of answer.matchAll(SPOKEN)) {
    const attrs = match[1] ?? ''
    const text = speakable(match[2] ?? '')
    if (text === '') continue
    parts.push({
      who: ATTR('who').exec(attrs)?.[1] ?? 'Facilitator',
      voice: ATTR('voice').exec(attrs)?.[1] || undefined,
      text,
    })
  }
  return parts
}

// Kokoro voice ids look like bm_george / af_heart; anything else is a macOS system voice.
export function isKokoroVoice(voice: string): boolean {
  return /^[a-z][fm]_[a-z]+$/.test(voice)
}

// Deterministic last line of defence: the prompt says "no code or paths", this enforces it.
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/(?:~|\.{1,2})?\/?(?:[\w.-]+\/){2,}[\w.-]*/g, ' ')
    .replace(/\b[\w-]+\.(?:tsx?|jsx?|mjs|md|json|prisma|sql|sh|py|css|ya?ml|env)\b/g, ' ')
    .replace(/[*_#>|{}[\]<]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Commands a board session must never run, whatever was said out loud.
const DESTRUCTIVE: readonly (readonly [RegExp, string])[] = [
  [/\brm\s+-[a-zA-Z]*(?:rf|fr)[a-zA-Z]*\b|\brm\s+-[a-zA-Z]*r[a-zA-Z]*\s+-[a-zA-Z]*f/, 'rm -rf'],
  [/\bgit\s+push\b[^\n;&|]*(?:--force\b|--force-with-lease\b|\s-f\b)/, 'git push --force'],
  [/\bgit\s+reset\s+--hard\b/, 'git reset --hard'],
  [/\bgit\s+clean\s+-[a-zA-Z]*f/, 'git clean -f'],
  [/\bprisma\s+migrate\s+reset\b/, 'prisma migrate reset'],
  [/\bprisma\s+db\s+drop\b/, 'prisma db drop'],
  [/--accept-data-loss\b/, '--accept-data-loss'],
  [/\b(?:drop\s+(?:database|table|schema)|truncate\s+table)\b/i, 'DROP / TRUNCATE'],
  [/\bsudo\b/, 'sudo'],
  [/\bchmod\s+-R\s+777\b/, 'chmod -R 777'],
]

export function destructiveMatch(command: string): string | undefined {
  return DESTRUCTIVE.find(([pattern]) => pattern.test(command))?.[1]
}

// ---- Hands-free listening: what the board-ears helper reports, and when you've finished.

export type EarsEvent =
  | { event: 'ready' }
  | { event: 'tick' }
  | { event: 'speech_start'; at: number }
  | { event: 'segment'; text: string; startedAt: number; endedAt: number }
  | { event: 'error'; message: string }

// The helper writes JSON lines; a piece of output may hold part of a line, or several.
export function readEvents(buffer: string): { events: EarsEvent[]; rest: string } {
  const lines = buffer.split('\n')
  const rest = lines.pop() ?? ''
  const events: EarsEvent[] = []
  for (const line of lines) {
    if (!line.trim().startsWith('{')) continue
    try {
      events.push(JSON.parse(line) as EarsEvent)
    } catch {
      // Not ours: library noise that slipped onto stdout.
    }
  }
  return { events, rest }
}

// Only speech that began after your turn opened counts; anything earlier was the board or background.
export function isYourTurn(startedAt: number, listeningSince: number | undefined): boolean {
  return listeningSince !== undefined && startedAt >= listeningSince
}

const FILLER = new Set(['um', 'uh', 'erm', 'er', 'hmm', 'mm', 'ah', 'oh', 'like', 'so', 'and', 'but', 'because', 'or', 'then', 'okay', 'ok', 'yeah', 'well'])
const TRAILING = /(?:,|\b(?:and|so|but|because|or|um|uh|erm|er|like|then|if|that|which|with|to|the|a|of))\s*[.…]*$/i

export const PAUSE_MS = 600
export const LONG_PAUSE_MS = 1800

// How long to wait for more speech after a stretch ends: longer when the sentence sounds unfinished.
export function pauseAfter(heardSoFar: string): number {
  return TRAILING.test(heardSoFar.trim()) ? LONG_PAUSE_MS : PAUSE_MS
}

// The prompt to submit, or undefined for a fragment or filler that shouldn't become a turn.
export function utterance(segments: readonly string[]): string | undefined {
  const text = segments.join(' ').replace(/\s+/g, ' ').replace(/^\/+/, '').trim()
  const words = text.toLowerCase().match(/[a-z0-9']+/g) ?? []
  if (words.length < 2 || words.every(word => FILLER.has(word))) return undefined
  return text
}
