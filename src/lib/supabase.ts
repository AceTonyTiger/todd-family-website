import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { authFlowTypeForUrl } from './authCallback'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

// This client is intentionally inert until local environment values are supplied.
// Creating it does not authenticate, query, or modify a Supabase project.
export const supabase: SupabaseClient | null = url && key ? createClient(url, key, {
  // Invite links use an implicit token callback because the recipient may open
  // the email on a different device from the administrator who sent it. All
  // ordinary sign-in and recovery flows stay on PKCE. Defer callback parsing
  // until AuthProvider subscribes so fast recovery events are not lost.
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: authFlowTypeForUrl(window.location.href), skipAutoInitialize: true },
}) : null
export const supabaseConfigured = Boolean(supabase)
