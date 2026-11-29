import { expect, test } from 'claude-code/testing'

import {
  destructiveMatch,
  isKokoroVoice,
  isYourTurn,
  LONG_PAUSE_MS,
  parseSpoken,
  PAUSE_MS,
  pauseAfter,
  readEvents,
  speakable,
  utterance,
} from './lib'

test('tells Kokoro voices from system voices', () => {
  expect(isKokoroVoice('bm_george')).toBe(true)
  expect(isKokoroVoice('af_heart')).toBe(true)
  expect(isKokoroVoice('Daniel')).toBe(false)
  expect(isKokoroVoice('Shelley (English (UK))')).toBe(false)
})

test('parses speakers, voices and order', () => {
  const answer = [
    'Written detail above.',
    '<spoken who="Facilitator" voice="Daniel">Two views on this.</spoken>',
    '<spoken who="Product" voice="Shelley (English (UK))">Cut the admin screen.</spoken>',
    '<spoken who="Engineering">Disagree, it is needed for recovery.</spoken>',
  ].join('\n')
  expect(parseSpoken(answer)).toEqual([
    { who: 'Facilitator', voice: 'Daniel', text: 'Two views on this.' },
    { who: 'Product', voice: 'Shelley (English (UK))', text: 'Cut the admin screen.' },
    { who: 'Engineering', voice: undefined, text: 'Disagree, it is needed for recovery.' },
  ])
})

test('no spoken block yields nothing', () => {
  expect(parseSpoken('Just a written answer.')).toEqual([])
})

test('strips code, paths and file names before speaking', () => {
  const text = speakable('I changed `computeHash()` in apps/api/src/services/report.ts and package.json, see https://x.dev/a.')
  expect(text.includes('computeHash')).toBe(false)
  expect(text.includes('apps/api')).toBe(false)
  expect(text.includes('package.json')).toBe(false)
  expect(text.includes('https')).toBe(false)
})

test('blocks destructive commands', () => {
  expect(destructiveMatch('rm -rf node_modules')).toBe('rm -rf')
  expect(destructiveMatch('rm -r -f build')).toBe('rm -rf')
  expect(destructiveMatch('git push --force origin main')).toBe('git push --force')
  expect(destructiveMatch('git push -f')).toBe('git push --force')
  expect(destructiveMatch('git reset --hard HEAD~1')).toBe('git reset --hard')
  expect(destructiveMatch('pnpm --filter api exec prisma migrate reset')).toBe('prisma migrate reset')
  expect(destructiveMatch('prisma db push --accept-data-loss')).toBe('--accept-data-loss')
  expect(destructiveMatch('psql -c "DROP TABLE users"')).toBe('DROP / TRUNCATE')
})

test('allows everyday commands', () => {
  expect(destructiveMatch('git status')).toBeUndefined()
  expect(destructiveMatch('git push origin feature/x')).toBeUndefined()
  expect(destructiveMatch('rm apps/web/old.ts')).toBeUndefined()
  expect(destructiveMatch('pnpm test')).toBeUndefined()
})

test('reads helper events across split output and skips noise', () => {
  const first = readEvents('E5RT noise{"event":"ready"}\n{"event":"speech_start","at":5}\n{"event":"seg')
  expect(first.events).toEqual([{ event: 'speech_start', at: 5 }])
  const second = readEvents(first.rest + 'ment","text":"hi there","startedAt":5,"endedAt":9}\n')
  expect(second.events).toEqual([{ event: 'segment', text: 'hi there', startedAt: 5, endedAt: 9 }])
  expect(second.rest).toBe('')
})

test('only speech that began during your turn counts', () => {
  expect(isYourTurn(1000, undefined)).toBe(false)
  expect(isYourTurn(999, 1000)).toBe(false)
  expect(isYourTurn(1000, 1000)).toBe(true)
})

test('waits longer when the sentence sounds unfinished', () => {
  expect(pauseAfter('Let us review the wizard.')).toBe(PAUSE_MS)
  expect(pauseAfter('I think we should do it and')).toBe(LONG_PAUSE_MS)
  expect(pauseAfter('so the question is, um')).toBe(LONG_PAUSE_MS)
  expect(pauseAfter('first the photos,')).toBe(LONG_PAUSE_MS)
})

test('joins stretches into one prompt and drops fragments and filler', () => {
  expect(utterance(['I think we should,', 'because users know their sizes.'])).toBe(
    'I think we should, because users know their sizes.',
  )
  expect(utterance(['Um.'])).toBeUndefined()
  expect(utterance(['Um, so, yeah.'])).toBeUndefined()
  expect(utterance(['Hello'])).toBeUndefined()
  expect(utterance(['/clear everything now'])).toBe('clear everything now')
})
