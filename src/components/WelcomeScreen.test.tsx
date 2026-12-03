import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AuthContext, type AuthContextValue } from '../auth/AuthProvider'
import { WelcomeScreen } from './WelcomeScreen'

const { downloadBlob } = vi.hoisted(() => ({ downloadBlob: vi.fn() }))
vi.mock('../lib/privateMedia', () => ({
  createFamilyMediaSignedUrls: vi.fn(async () => ({})),
  downloadFamilyMediaBlob: downloadBlob,
}))
vi.mock('../lib/localArchiveSync', () => ({ localArchiveSyncEnabled: () => true }))

describe('welcome soundtrack controls', () => {
  beforeEach(() => {
    downloadBlob.mockResolvedValue(new Blob(['synthetic audio fixture'], { type: 'audio/mpeg' }))
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:synthetic-welcome-audio') })
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  })

  afterEach(() => vi.restoreAllMocks())

  it('starts at the saved volume and lets the sound button mute without dismissing the montage', async () => {
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = () => chain
    chain.order = () => chain
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve, reject)
    const auth = {
      client: { from: vi.fn(() => chain) },
      membership: { id: 'test-membership', family_id: 'test-family', role: 'administrator', status: 'active' },
    } as unknown as AuthContextValue
    const onEnter = vi.fn()
    const { container } = render(<AuthContext.Provider value={auth}><WelcomeScreen music={{ welcome_music_enabled: true, welcome_music_media_id: 'test-audio', welcome_music_volume: 0.3 }} onEnter={onEnter} /></AuthContext.Provider>)

    const mute = await screen.findByRole('button', { name: 'Mute welcome music' })
    const audio = container.querySelector('audio') as HTMLAudioElement
    await waitFor(() => expect(audio.volume).toBe(0.3))
    expect(audio.loop).toBe(true)
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalled()
    fireEvent.play(audio)
    await waitFor(() => expect(mute).toHaveAttribute('aria-pressed', 'true'))

    fireEvent.click(mute)
    expect(audio.muted).toBe(true)
    expect(screen.getByRole('button', { name: 'Unmute welcome music' })).toBeInTheDocument()
    expect(onEnter).not.toHaveBeenCalled()
  })

  it('offers an enable-sound button when autoplay is blocked', async () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValueOnce(new Error('autoplay blocked')).mockResolvedValue(undefined)
    const chain: Record<string, unknown> = {}
    chain.select = () => chain
    chain.eq = () => chain
    chain.order = () => chain
    chain.then = (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve, reject)
    const auth = { client: { from: vi.fn(() => chain) }, membership: { id: 'test-membership', family_id: 'test-family', role: 'administrator', status: 'active' } } as unknown as AuthContextValue
    const onEnter = vi.fn()
    render(<AuthContext.Provider value={auth}><WelcomeScreen music={{ welcome_music_enabled: true, welcome_music_media_id: 'test-audio' }} onEnter={onEnter} /></AuthContext.Provider>)

    const enable = await screen.findByRole('button', { name: 'Enable welcome music' })
    fireEvent.click(enable)
    expect(await screen.findByRole('button', { name: 'Mute welcome music' })).toBeInTheDocument()
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2)
    expect(onEnter).not.toHaveBeenCalled()
  })
})
