import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

// This client is intentionally inert until local environment values are supplied.
// Creating it does not authenticate, query, or modify a Supabase project.
export const supabase: SupabaseClient | null = url && key ? createClient(url, key, {
  // Let AuthProvider subscribe before URL callback processing starts. Otherwise
  // a fast PKCE recovery redirect can emit PASSWORD_RECOVERY before React mounts.
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', skipAutoInitialize: true },
}) : null
export const supabaseConfigured = Boolean(supabase)
