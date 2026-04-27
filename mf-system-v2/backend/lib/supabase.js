// lib/supabase.js
// Server-side Supabase client using the service role key (bypasses RLS).
// Never expose SUPABASE_SERVICE_ROLE_KEY to the browser.

import { createClient } from "@supabase/supabase-js";

const url  = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anonKey     = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceKey) {
  throw new Error(
    "Missing Supabase env vars. Set NEXT_PUBLIC_SUPABASE_URL, " +
    "NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY."
  );
}

// Admin client — use only in API routes (server-side)
export const supabaseAdmin = createClient(url, serviceKey, {
  auth: { persistSession: false },
});

// Anon client — safe for browser
export const supabaseAnon = createClient(url, anonKey);
