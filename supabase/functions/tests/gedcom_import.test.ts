import { importFamilyGedcomHandler, parseGedcomDate } from '../import-family-gedcom/index.ts'

const origin = 'http://localhost:5173'

Deno.test('GEDCOM date conversion preserves incomplete and approximate precision', () => {
  const year = parseGedcomDate('1900')
  if (year.date !== '1900-01-01' || year.date_precision !== 'year' || year.date_text !== '1900') throw new Error('Year-only date was not preserved.')
  const approximate = parseGedcomDate('ABT 10 MAY 1900')
  if (approximate.date !== null || approximate.date_precision !== 'approximate' || approximate.date_text !== 'ABT 10 MAY 1900') throw new Error('Approximate date was incorrectly made exact.')
  const month = parseGedcomDate('MAY 1900')
  if (month.date !== '1900-05-01' || month.date_precision !== 'month') throw new Error('Month-only date was not preserved.')
  const between = parseGedcomDate('BET 1900 AND 1902')
  if (between.date !== '1900-01-01' || between.date_end !== '1902-01-01' || between.date_precision !== 'between') throw new Error('Date range was not represented.')
})

Deno.test('GEDCOM import rejects unapproved origins before reading credentials', async () => {
  const response = await importFamilyGedcomHandler(new Request('https://local.invalid/import', {
    method: 'POST', headers: { origin: 'https://attacker.invalid', 'content-type': 'application/json' }, body: '{}',
  }))
  if (response.status !== 403) throw new Error(`Expected 403, got ${response.status}`)
})

Deno.test('GEDCOM import rejects missing JWT on the approved local origin', async () => {
  const previous = Deno.env.get('APP_ORIGINS')
  Deno.env.set('APP_ORIGINS', origin)
  try {
    const response = await importFamilyGedcomHandler(new Request('https://local.invalid/import', {
      method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ action: 'preview', family_id: '00000000-0000-0000-0000-000000000001' }),
    }))
    if (response.status !== 401) throw new Error(`Expected 401, got ${response.status}`)
  } finally {
    if (previous === undefined) Deno.env.delete('APP_ORIGINS')
    else Deno.env.set('APP_ORIGINS', previous)
  }
})
