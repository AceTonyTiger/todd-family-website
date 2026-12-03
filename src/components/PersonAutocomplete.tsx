import { useEffect, useId, useMemo, useRef, useState } from 'react'

export type PersonChoice = {
  id: string
  given_names: string
  surname: string
  maiden_or_previous_names: string[]
  alternate_names: string[]
  birth_date: string | null
  death_date: string | null
}

function label(person: PersonChoice) {
  return `${person.given_names} ${person.surname}`.trim().replace(/\s+/g, ' ') || 'Name not recorded'
}

function lifeYears(person: PersonChoice) {
  const year = (date: string | null) => date?.match(/^\d{4}/)?.[0]
  const birth = year(person.birth_date), death = year(person.death_date)
  if (birth && death) return `${birth}–${death}`
  if (birth) return `Born ${birth}`
  if (death) return `Died ${death}`
  return 'Dates not recorded'
}

export function PersonAutocomplete({ people, selectedId, photoByPerson, contextByPerson, onSelect, placeholder = 'Search family members' }: {
  people: PersonChoice[]
  selectedId: string
  photoByPerson?: Record<string, string>
  contextByPerson?: Record<string, string>
  onSelect: (personId: string) => void
  placeholder?: string
}) {
  const id = useId()
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const selected = people.find(person => person.id === selectedId)
  const choices = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase()
    if (!needle) return people.slice(0, 24)
    return people.filter(person => [person.given_names, person.surname, ...person.maiden_or_previous_names, ...person.alternate_names]
      .some(value => value.toLocaleLowerCase().includes(needle)) || label(person).toLocaleLowerCase().includes(needle))
      .slice(0, 30)
  }, [people, query])

  useEffect(() => {
    const close = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false) }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])

  const choose = (person: PersonChoice) => {
    onSelect(person.id)
    setQuery('')
    setOpen(false)
    inputRef.current?.blur()
  }
  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && choices.length) { event.preventDefault(); setOpen(true); setActive(index => Math.min(index < 0 ? 0 : index + 1, choices.length - 1)) }
    else if (event.key === 'ArrowUp' && choices.length) { event.preventDefault(); setOpen(true); setActive(index => index < 0 ? choices.length - 1 : Math.max(0, index - 1)) }
    else if (event.key === 'Enter' && open && choices.length) { event.preventDefault(); choose(choices[active] ?? choices[0]) }
    else if (event.key === 'Escape') { setOpen(false); setQuery('') }
  }

  return <div className="person-autocomplete" ref={rootRef}>
    <label className="person-autocomplete-label" htmlFor={`${id}-input`}>Starting person</label>
    <input
      ref={inputRef}
      id={`${id}-input`}
      role="combobox"
      aria-label="Starting person"
      data-selected-person-id={selectedId}
      aria-autocomplete="list"
      aria-expanded={open}
      aria-controls={`${id}-options`}
      aria-activedescendant={open && choices[active] ? `${id}-option-${active}` : undefined}
      autoComplete="off"
      placeholder={placeholder}
      value={query || (!open && selected ? label(selected) : '')}
      onFocus={() => { setOpen(true); setActive(-1); setQuery('') }}
      onChange={event => { setQuery(event.target.value); setOpen(true); setActive(-1) }}
      onKeyDown={onKeyDown}
    />
    {open && <div className="person-autocomplete-results" id={`${id}-options`} role="listbox" aria-label="Matching family members">
      {choices.length ? choices.map((person, index) => {
        const photo = photoByPerson?.[person.id]
        const context = contextByPerson?.[person.id]
        const sameNameCount = choices.filter(option => label(option).toLocaleLowerCase() === label(person).toLocaleLowerCase()).length
        return <button
          type="button"
          role="option"
          aria-selected={person.id === selectedId || index === active}
          id={`${id}-option-${index}`}
          data-person-id={person.id}
          className={`person-autocomplete-option ${person.id === selectedId ? 'is-selected' : ''}`}
          key={person.id}
          onMouseEnter={() => setActive(index)}
          onClick={() => choose(person)}
        >
          <span className="person-autocomplete-avatar">{photo ? <img src={photo} alt="" loading="lazy" decoding="async" /> : <span aria-hidden="true">{`${person.given_names.trim()[0] ?? ''}${person.surname.trim()[0] ?? ''}`.toLocaleUpperCase() || '?'}</span>}</span>
          <span className="person-autocomplete-copy"><strong>{label(person)}</strong><small>{lifeYears(person)}{sameNameCount > 1 && context ? ` · ${context}` : ''}</small></span>
        </button>
      }) : <p className="person-autocomplete-empty">No matching family members</p>}
      {query && choices.length === 30 && <p className="person-autocomplete-hint">Showing the first 30 matches. Add more of the name to narrow results.</p>}
    </div>}
  </div>
}
