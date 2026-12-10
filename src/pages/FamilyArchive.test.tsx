import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthContext } from '../auth/AuthProvider'
import { ViewAsContext } from '../auth/ViewAsContext'
import { FamilyArchive } from './FamilyArchive'

afterEach(() => {
  cleanup()
  window.sessionStorage.clear()
})

describe('Family Tree defaults', () => {
  it('opens in immediate family at two generations for every access role and keeps the controls adjustable', () => {
    for (const role of ['administrator', 'family_member', 'read_only'] as const) {
      window.sessionStorage.clear()
      const { unmount } = render(
        <AuthContext.Provider value={{ client: null, configured: false, loading: false, user: null, secureLinkUserId: null, secureLinkType: null, membership: null, familyName: 'Family', error: null, signIn: async () => null, signOut: async () => undefined, requestPasswordReset: async () => null, updatePassword: async () => null, acceptInvitation: async () => null, refreshMembership: async () => undefined }}>
          <ViewAsContext.Provider value={{ actualRole: role, effectiveRole: role, previewRole: null, setPreviewRole: () => undefined }}>
            <FamilyArchive view="tree" onNavigate={() => undefined} selectedPersonId="" onPersonSelect={() => undefined} />
          </ViewAsContext.Provider>
        </AuthContext.Provider>,
      )

      expect(screen.getByRole('combobox', { name: 'Family tree view' })).toHaveValue('immediate')
      expect(screen.getByRole('combobox', { name: 'Generations each way' })).toHaveValue('2')
      fireEvent.change(screen.getByRole('combobox', { name: 'Generations each way' }), { target: { value: '3' } })
      expect(screen.getByRole('combobox', { name: 'Generations each way' })).toHaveValue('3')
      unmount()
    }
  })
})
