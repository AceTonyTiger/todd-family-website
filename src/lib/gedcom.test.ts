import { describe, expect, it } from 'vitest'
import { parseGedcom } from './gedcom'

const fixture = `0 HEAD\n1 SOUR TEST\n1 CHAR UTF-8\n0 @I1@ INDI\n1 NAME Alex /Example/\n1 BIRT\n2 DATE ABT 1900\n2 PLAC Example Village\n1 FAMS @F1@\n0 @I2@ INDI\n1 NAME Jamie /Example/\n1 FAMC @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n1 MARR\n2 DATE 1925\n0 TRLR`

describe('GEDCOM local preview parser', () => {
  it('reads individuals, approximate dates, places, family groups and parent-child links', () => {
    const parsed = parseGedcom(fixture)
    expect(parsed.errors).toEqual([])
    expect(parsed.people).toHaveLength(2)
    expect(parsed.people[0]).toMatchObject({ xref: '@I1@', givenNames: 'Alex', surname: 'Example', birth: { rawDate: 'ABT 1900', precision: 'approximate', place: 'Example Village' } })
    expect(parsed.families[0]).toMatchObject({ xref: '@F1@', spouses: ['@I1@'], children: ['@I2@'], marriage: { rawDate: '1925' } })
  })

  it('flags missing headers, trailers, and references without crashing', () => {
    const parsed = parseGedcom('0 @I1@ INDI\n1 NAME Solo /Person/\n1 FAMC @F404@')
    expect(parsed.errors).toContain('Missing required HEAD record.')
    expect(parsed.errors).toContain('Missing required TRLR record.')
    expect(parsed.errors.some((item) => item.includes('missing family @F404@'))).toBe(true)
  })

  it('does not flag a same-name match without an exact full birth date', () => {
    const parsed = parseGedcom(fixture, [{ given_names: 'Alex', surname: 'Example', birth_date: '1900-01-01' }])
    expect(parsed.duplicates).toEqual([])
  })

  it('flags an existing profile only when its exact full birth date also matches', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Alex /Example/\n1 BIRT\n2 DATE 19 JUL 1962\n0 TRLR`, [{ given_names: 'Alex', surname: 'Example', birth_date: '1962-07-19' }])
    expect(parsed.duplicates).toEqual([{ incoming: '@I1@', existing: 'alex example' }])
  })

  it('accepts intentionally incomplete family groups and warns for review', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Pat /Sample/\n1 FAMS @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n0 TRLR`)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings).toContain('@F1@: family group has fewer than two recorded spouses; this is allowed for incomplete records.')
  })

  it('warns when existing INDI and FAM spouse/child references are not reciprocal', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Pat /Sample/\n1 FAMS @F2@\n1 FAMC @F2@\n0 @I2@ INDI\n1 NAME Chris /Sample/\n1 FAMC @F1@\n0 @F1@ FAM\n1 HUSB @I1@\n1 CHIL @I2@\n0 @F2@ FAM\n1 HUSB @I2@\n0 TRLR`)
    expect(parsed.errors).toEqual([])
    expect(parsed.warnings.some((item) => item.includes('not reciprocal in FAM.CHIL'))).toBe(true)
    expect(parsed.warnings.some((item) => item.includes('not reciprocal in FAM spouse fields'))).toBe(true)
  })

  it('reports repeated FAM signatures for review without removing or merging them', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Pat /Sample/\n1 FAMS @F1@\n1 FAMS @F2@\n0 @I2@ INDI\n1 NAME Chris /Sample/\n1 FAMS @F1@\n1 FAMS @F2@\n0 @I3@ INDI\n1 NAME Alex /Sample/\n1 FAMC @F1@\n1 FAMC @F2@\n0 @F1@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n0 @F2@ FAM\n1 HUSB @I1@\n1 WIFE @I2@\n1 CHIL @I3@\n0 TRLR`)
    expect(parsed.families).toHaveLength(2)
    expect(parsed.warnings.some((item) => item.includes('Possible duplicate FAM records'))).toBe(true)
  })

  it('preserves GEDCOM continued notes and rejects duplicate record identifiers', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Pat /Sample/\n1 NOTE First line\n2 CONT Second line\n0 @I1@ NOTE duplicate\n0 TRLR`)
    expect(parsed.people[0].notes).toEqual(['First line\nSecond line'])
    expect(parsed.errors.some((item) => item.includes('duplicate record identifier @I1@'))).toBe(true)
  })

  it('captures maiden and alternative names for search without guessing aliases', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Alex /Example/\n1 NAME Alex /Birthname/\n2 TYPE maiden\n1 NAME Lex /Example/\n2 TYPE aka\n1 NICK Ally\n0 TRLR`)
    expect(parsed.people[0].maidenNames).toEqual(['Alex Birthname'])
    expect(parsed.people[0].alternateNames).toEqual(['Lex Example', 'Ally'])
  })

  it('does not label distinct source xrefs as duplicates based on names and dates', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @I1@ INDI\n1 NAME Alex /Example/\n1 BIRT\n2 DATE 1900\n0 @I2@ INDI\n1 NAME Alex /Example/\n1 BIRT\n2 DATE 1900\n0 TRLR`)
    expect(parsed.errors).toEqual([])
    expect(parsed.possibleDuplicates).toEqual([])
    expect(parsed.people).toHaveLength(2)
    expect(parsed.warnings.some((warning) => warning.includes('same-name'))).toBe(false)
  })

  it('resolves repository records into source metadata rather than dropping repository details', () => {
    const parsed = parseGedcom(`0 HEAD\n0 @R1@ REPO\n1 NAME Example Archive\n1 ADDR Example Street\n2 CITY Example Town\n0 @S1@ SOUR\n1 TITL Synthetic register\n1 REPO @R1@\n0 @I1@ INDI\n1 NAME Alex /Example/\n0 TRLR`)
    expect(parsed.records.find((record) => record.type === 'SOUR')?.raw.children).toContainEqual(expect.objectContaining({ tag: 'REPO', value: 'Example Archive, Example Street, Example Town' }))
  })
})
