const allowedHosts = new Set(['drive.google.com', 'docs.google.com', 'dropbox.com', 'www.dropbox.com'])
export const MAX_PRIVATE_VIDEO_PREVIEW_BYTES = 15 * 1024 * 1024

/** Only accept direct HTTPS sharing pages from the two documented providers. */
export function validateExternalVideoUrl(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname.toLowerCase()) || url.username || url.password || url.toString().length > 2000) return null
    if (!url.pathname || url.pathname === '/') return null
    return url.toString()
  } catch {
    return null
  }
}

export function isAllowedEditedVideoPreview(file: Pick<File, 'name' | 'type' | 'size'>): boolean {
  return file.name.toLowerCase().endsWith('.mp4') && file.type === 'video/mp4' && file.size > 0 && file.size <= MAX_PRIVATE_VIDEO_PREVIEW_BYTES
}
