export function publicAssetUrl(source: string): string {
  if (!source || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(source)) return source
  const asset = source.replace(/^\/+/, '')
  if (!/^(?:images|media|our-family-heritage-favicon\.svg|family-tree-logo\.svg)(?:\/|$)/.test(asset)) return source
  return `${import.meta.env.BASE_URL}${asset}`
}
