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

/** Convert a Google Drive share page into its embeddable preview URL. */
export function googleDrivePreviewUrl(value: string): string | null {
  const safe = validateExternalVideoUrl(value)
  if (!safe) return null
  try {
    const url = new URL(safe)
    if (!['drive.google.com', 'docs.google.com'].includes(url.hostname.toLowerCase())) return null
    const match = url.pathname.match(/\/file\/d\/([\w-]+)/)
    const id = match?.[1] ?? url.searchParams.get('id')
    if (!id || !/^[\w-]{8,200}$/.test(id)) return null
    return `https://drive.google.com/file/d/${encodeURIComponent(id)}/preview`
  } catch {
    return null
  }
}

export function isAllowedEditedVideoPreview(file: Pick<File, 'name' | 'type' | 'size'>): boolean {
  return file.name.toLowerCase().endsWith('.mp4') && file.type === 'video/mp4' && file.size > 0 && file.size <= MAX_PRIVATE_VIDEO_PREVIEW_BYTES
}
