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
