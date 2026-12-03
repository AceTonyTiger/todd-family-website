import { createContext, useContext } from 'react'
import type { FamilyRole } from './AuthProvider'

export type ViewAsContextValue = {
  actualRole: FamilyRole
  effectiveRole: FamilyRole
  previewRole: FamilyRole | null
  setPreviewRole: (role: FamilyRole | null) => void
}

export const ViewAsContext = createContext<ViewAsContextValue | null>(null)

export function useViewAs() {
  const value = useContext(ViewAsContext)
  if (!value) throw new Error('ViewAsContext is only available inside the authenticated family site.')
  return value
}
