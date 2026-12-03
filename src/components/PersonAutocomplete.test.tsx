import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PersonAutocomplete, type PersonChoice } from './PersonAutocomplete'

afterEach(cleanup)

const people: PersonChoice[] = [
  { id: 'one', given_names: 'Alex', surname: 'Todd', maiden_or_previous_names: ['Riddell'], alternate_names: ['Lex'], birth_date: '1930-01-01', death_date: '2000-01-01' },
  { id: 'two', given_names: 'Alex', surname: 'Todd', maiden_or_previous_names: [], alternate_names: [], birth_date: '1970-01-01', death_date: null },
]

describe('canonical family member selector', () => {
  it('searches maiden and alternative names and selects by keyboard', () => {
    const onSelect = vi.fn()
    render(<PersonAutocomplete people={people} selectedId="two" onSelect={onSelect} />)
    const input = screen.getByRole('combobox', { name: 'Starting person' })
    fireEvent.change(input, { target: { value: 'Riddell' } })
    expect(screen.getAllByRole('option')).toHaveLength(1)
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelect).toHaveBeenCalledWith('one')
  })

  it('distinguishes same-name people with life dates and family context', () => {
    render(<PersonAutocomplete people={people} selectedId="one" contextByPerson={{ one: 'Child of Parent One', two: 'Child of Parent Two' }} onSelect={() => undefined} />)
    fireEvent.focus(screen.getByRole('combobox', { name: 'Starting person' }))
    expect(screen.getByText(/1930–2000 · Child of Parent One/)).toBeInTheDocument()
    expect(screen.getByText(/Born 1970 · Child of Parent Two/)).toBeInTheDocument()
  })

  it('uses the first ArrowDown press to highlight the first result', () => {
    render(<PersonAutocomplete people={people} selectedId="two" onSelect={() => undefined} />)
    const input = screen.getByRole('combobox', { name: 'Starting person' })
    fireEvent.focus(input)
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    expect(input).toHaveAttribute('aria-activedescendant', expect.stringContaining('option-0'))
  })
})
