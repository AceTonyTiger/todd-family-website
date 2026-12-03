export const SITE_BRAND_NAME = 'Our Family Heritage'
export const SITE_BRAND_SUBTITLE = 'Our Story, Through the Generations'
export const FAMILY_FACING_URL = 'https://tinyurl.com/OurFamilyGenerations'

/** Treat the previous default site title as legacy branding, while preserving
 * any custom title entered by an administrator. */
export function brandedSiteTitle(value?: string | null): string {
  return !value || value === 'The Todd Family' ? SITE_BRAND_NAME : value
}
