import { useMemo, useState } from 'react'

type Person = { id: string; given_names: string; surname: string; birth_date: string | null }
export function FamilyPersonMultiSelect({ people, value, onChange }: { people: Person[]; value: string[]; onChange: (ids: string[]) => void }) {
  const [query, setQuery] = useState('')
  const filtered = useMemo(() => people.filter(person => `${person.given_names} ${person.surname}`.toLowerCase().includes(query.trim().toLowerCase())), [people, query])
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter(item => item !== id) : [...value, id])
  return <fieldset className="notice-people-picker"><legend>Relevant individuals</legend><input aria-label="Search family members" placeholder="Search names…" value={query} onChange={event => setQuery(event.target.value)} />{value.length > 0 && <p className="selected-people">{value.map(id => people.find(person => person.id === id)).filter(Boolean).map(person => <button type="button" key={person!.id} onClick={() => toggle(person!.id)}>{person!.given_names} {person!.surname} ×</button>)}</p>}<div>{filtered.map(person => <label key={person.id}><input type="checkbox" checked={value.includes(person.id)} onChange={() => toggle(person.id)} />{person.given_names} {person.surname}{person.birth_date ? ` · ${new Date(person.birth_date).getUTCFullYear()}` : ''}</label>)}{filtered.length === 0 && <small>No matching family members.</small>}</div></fieldset>
}
