import { describe, expect, it } from 'vitest'
import { isAllowedEditedVideoPreview, MAX_PRIVATE_VIDEO_PREVIEW_BYTES, validateExternalVideoUrl } from './externalVideoLink'

describe('external full-video links', () => {
  it('accepts HTTPS sharing URLs from Google Drive and Dropbox', () => {
    expect(validateExternalVideoUrl('https://drive.google.com/file/d/example/view?usp=sharing')).toContain('drive.google.com/file/d/example')
    expect(validateExternalVideoUrl('https://www.dropbox.com/scl/fi/example/film.mp4?rlkey=sample&dl=0')).toContain('www.dropbox.com/scl/fi/example')
  })

  it('rejects unsupported hosts, insecure schemes, credentials, and malformed values', () => {
    for (const value of [
      'http://drive.google.com/file/d/example/view',
      'https://drive.google.com.evil.test/file/d/example/view',
      'https://example.test/video',
      'https://user:pass@dropbox.com/s/example',
      'javascript:alert(1)',
      'not a URL',
    ]) expect(validateExternalVideoUrl(value)).toBeNull()
  })

  it('allows only MP4 preview clips within the private bucket upload cap', () => {
    expect(isAllowedEditedVideoPreview({ name: 'preview.mp4', type: 'video/mp4', size: 1000 })).toBe(true)
    expect(isAllowedEditedVideoPreview({ name: 'recording.mov', type: 'video/quicktime', size: 1000 })).toBe(false)
    expect(isAllowedEditedVideoPreview({ name: 'preview.mp4', type: 'video/mp4', size: MAX_PRIVATE_VIDEO_PREVIEW_BYTES + 1 })).toBe(false)
  })
})
