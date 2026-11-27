import { expect, test } from 'claude-code/testing'

import { destructiveMatch, isKokoroVoice, parseSpoken, speakable } from './lib'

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
