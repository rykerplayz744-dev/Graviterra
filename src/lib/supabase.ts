import { createClient, SupabaseClient } from '@supabase/supabase-js';
import SUPABASE_SETUP_SQL from '../../supabase/schema.sql?raw';

export { SUPABASE_SETUP_SQL };

function normalizeSupabaseUrl(raw: string | undefined): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
}

export const SUPABASE_URL = normalizeSupabaseUrl(import.meta.env.VITE_SUPABASE_URL);
const SUPABASE_KEY = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || '').trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_KEY);

export const supabase: SupabaseClient = createClient(
  SUPABASE_URL || 'https://placeholder.supabase.co',
  SUPABASE_KEY || 'placeholder-key',
  {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
    realtime: {
      params: {
        eventsPerSecond: 30,
      },
    },
  }
);

export function createEphemeralSupabaseClient(): SupabaseClient {
  return createClient(
    SUPABASE_URL || 'https://placeholder.supabase.co',
    SUPABASE_KEY || 'placeholder-key',
    {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storageKey: `graviterra_ephemeral_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      },
    }
  );
}

export function isMissingManagedAccountsError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const msg = (
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message?: unknown }).message)
      : String(error)
  ).toLowerCase();

  if (msg.includes('managed_accounts')) {
    return (
      code === '42P01' ||
      code === 'PGRST205' ||
      code === 'PGRST204' ||
      msg.includes('could not find the table') ||
      msg.includes('does not exist') ||
      msg.includes('schema cache')
    );
  }
  return false;
}

export function isMissingSchemaError(error: unknown): boolean {
  if (!error) return false;
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  if (code === '42P01' || code === 'PGRST205' || code === 'PGRST204') {
    return true;
  }
  const msg = (
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message?: unknown }).message)
      : String(error)
  ).toLowerCase();

  return (
    msg.includes('could not find the table') ||
    msg.includes('relation "public.levels" does not exist') ||
    msg.includes('relation "public.profiles" does not exist') ||
    msg.includes('relation "public.managed_accounts" does not exist') ||
    msg.includes('schema cache')
  );
}

export function formatSupabaseError(error: unknown, fallback: string): string {
  if (!error) return fallback;
  if (isMissingSchemaError(error)) {
    return 'Supabase tables are not set up yet. Paste the SQL schema into your Supabase SQL Editor and click Run.';
  }
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'object' && error !== null && 'message' in error) {
    const msg = String((error as { message?: unknown }).message || '');
    if (msg) return msg;
  }
  return fallback;
}
