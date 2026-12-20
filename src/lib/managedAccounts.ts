import type { User } from '@supabase/supabase-js';
import { LevelRecord, ManagedAccountRecord } from '../types/game';
import {
  createEphemeralSupabaseClient,
  formatSupabaseError,
  isMissingManagedAccountsError,
  supabase,
  SUPABASE_URL,
} from './supabase';
import {
  rowToLevel,
  sanitizeColor,
  sanitizeUsername,
  SupabaseLevelRow,
} from './levelService';

function resolveManagedEmailDomain(): string {
  try {
    if (SUPABASE_URL) {
      const host = new URL(SUPABASE_URL).hostname.trim().toLowerCase();
      if (host && host.includes('.')) {
        return host;
      }
    }
  } catch {
    // Fall through to default
  }
  return 'supabase.co';
}

export const MANAGED_EMAIL_DOMAIN = resolveManagedEmailDomain();
const LEGACY_MANAGED_DOMAIN = 'friend.graviterra.app';
const LOGIN_USERNAME_REGEX = /^[a-z0-9][a-z0-9_-]{2,23}$/;

interface ManagedAccountRow {
  id: string;
  manager_id: string;
  login_username: string;
  display_name: string;
  avatar_color: string;
  is_disabled: boolean;
  created_at?: string;
  updated_at?: string;
}

function rowToManagedAccount(row: ManagedAccountRow): ManagedAccountRecord {
  return {
    id: row.id,
    managerId: row.manager_id,
    loginUsername: row.login_username,
    displayName: sanitizeUsername(row.display_name),
    avatarColor: sanitizeColor(row.avatar_color),
    isDisabled: Boolean(row.is_disabled),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function isManagedSyntheticEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const lower = email.trim().toLowerCase();
  return (
    lower.endsWith(`@${MANAGED_EMAIL_DOMAIN}`) ||
    lower.endsWith('.supabase.co') ||
    lower.endsWith('@supabase.co') ||
    lower.endsWith(`@${LEGACY_MANAGED_DOMAIN}`)
  );
}

export function normalizeLoginUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function validateLoginUsername(
  raw: string
): { ok: true; username: string } | { ok: false; error: string } {
  const normalized = normalizeLoginUsername(raw);
  if (!normalized) {
    return { ok: false, error: 'Enter a login username.' };
  }
  if (normalized.includes('@')) {
    return { ok: false, error: 'Login usernames cannot contain @.' };
  }
  if (!LOGIN_USERNAME_REGEX.test(normalized)) {
    return {
      ok: false,
      error:
        'Use 3–24 characters: letters, numbers, underscores, or hyphens (starting with a letter or number).',
    };
  }
  return { ok: true, username: normalized };
}

export function toManagedLoginEmail(loginUsername: string): string {
  return `${normalizeLoginUsername(loginUsername)}@${MANAGED_EMAIL_DOMAIN}`;
}

/**
 * Resolves the sign-in input ("Email address / Username").
 * - Inputs containing "@" are treated as normal email accounts (never matched by changeable display usernames).
 * - Inputs without "@" ONLY resolve to managed friend account login usernames via the reserved domain.
 */
export function resolveSignInIdentifier(
  rawIdentifier: string
):
  | { ok: true; email: string; isUsernameLogin: boolean; normalizedUsername?: string }
  | { ok: false; error: string } {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) {
    return { ok: false, error: 'Enter your email address or friend username.' };
  }

  if (trimmed.includes('@')) {
    return { ok: true, email: trimmed, isUsernameLogin: false };
  }

  const check = validateLoginUsername(trimmed);
  if (!check.ok) {
    return {
      ok: false,
      error:
        'Enter a valid email address, or a friend login username (3–24 letters, numbers, _ or -).',
    };
  }

  return {
    ok: true,
    email: toManagedLoginEmail(check.username),
    isUsernameLogin: true,
    normalizedUsername: check.username,
  };
}

export function getManagedLoginFromUser(user: User): string | null {
  if (!isManagedSyntheticEmail(user.email)) return null;
  const metaLogin =
    typeof user.user_metadata?.managed_login === 'string'
      ? normalizeLoginUsername(user.user_metadata.managed_login)
      : '';
  if (metaLogin && LOGIN_USERNAME_REGEX.test(metaLogin)) {
    return metaLogin;
  }
  const email = (user.email || '').trim().toLowerCase();
  const at = email.indexOf('@');
  return at > 0 ? email.slice(0, at) : null;
}

export interface ManagedAccountStatusResult {
  isManaged: boolean;
  active: boolean;
  reason?: string;
  record: ManagedAccountRecord | null;
  missingTable?: boolean;
}

export async function verifyManagedAccountStatus(user: User): Promise<ManagedAccountStatusResult> {
  if (!isManagedSyntheticEmail(user.email)) {
    return { isManaged: false, active: true, record: null };
  }

  const { data, error } = await supabase
    .from('managed_accounts')
    .select('id, manager_id, login_username, display_name, avatar_color, is_disabled, created_at, updated_at')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    if (isMissingManagedAccountsError(error)) {
      return {
        isManaged: true,
        active: false,
        missingTable: true,
        record: null,
        reason:
          'Friend accounts require the latest Supabase SQL schema update. Ask the account manager to run it once.',
      };
    }
    throw error;
  }

  if (!data) {
    return {
      isManaged: true,
      active: false,
      record: null,
      reason: 'This friend account was removed or is no longer active.',
    };
  }

  const record = rowToManagedAccount(data as ManagedAccountRow);
  if (record.isDisabled) {
    return {
      isManaged: true,
      active: false,
      record,
      reason: 'This friend account is currently paused by its account manager.',
    };
  }

  return {
    isManaged: true,
    active: true,
    record,
  };
}

export async function fetchManagedAccounts(
  managerUid: string
): Promise<{ accounts: ManagedAccountRecord[]; missingTable: boolean }> {
  const { data, error } = await supabase
    .from('managed_accounts')
    .select('id, manager_id, login_username, display_name, avatar_color, is_disabled, created_at, updated_at')
    .eq('manager_id', managerUid)
    .order('created_at', { ascending: false });

  if (error) {
    if (isMissingManagedAccountsError(error)) {
      return { accounts: [], missingTable: true };
    }
    throw new Error(formatSupabaseError(error, 'Failed to load friend accounts.'));
  }

  return {
    accounts: ((data ?? []) as ManagedAccountRow[]).map(rowToManagedAccount),
    missingTable: false,
  };
}

export async function createManagedFriendAccount(
  managerUid: string,
  input: {
    loginUsername: string;
    displayName: string;
    password: string;
    avatarColor: string;
  }
): Promise<ManagedAccountRecord> {
  const loginCheck = validateLoginUsername(input.loginUsername);
  if (!loginCheck.ok) {
    throw new Error(loginCheck.error);
  }
  const cleanPassword = input.password;
  if (cleanPassword.length < 6) {
    throw new Error('Password must be at least 6 characters.');
  }

  const normalizedLogin = loginCheck.username;
  const cleanDisplayName = sanitizeUsername(input.displayName || normalizedLogin);
  const cleanColor = sanitizeColor(input.avatarColor);
  const syntheticEmail = toManagedLoginEmail(normalizedLogin);

  // Quick pre-check so we catch missing table before creating an auth user
  const { error: probeErr } = await supabase
    .from('managed_accounts')
    .select('id')
    .eq('manager_id', managerUid)
    .limit(1);

  if (probeErr) {
    if (isMissingManagedAccountsError(probeErr)) {
      throw new Error(
        'Run the updated Supabase SQL setup script first so Friend Accounts can be saved.'
      );
    }
    throw new Error(formatSupabaseError(probeErr, 'Could not access managed accounts table.'));
  }

  // Create the friend account on an isolated ephemeral client so the manager stays signed in
  const ephemeral = createEphemeralSupabaseClient();
  let friendUserId: string | null = null;

  const { data: signUpData, error: signUpErr } = await ephemeral.auth.signUp({
    email: syntheticEmail,
    password: cleanPassword,
    options: {
      data: {
        username: cleanDisplayName,
        managed_login: normalizedLogin,
        manager_id: managerUid,
        is_managed: true,
      },
    },
  });

  if (signUpErr) {
    const msg = signUpErr.message.toLowerCase();
    if (msg.includes('already registered') || msg.includes('already exists')) {
      // If a previous attempt created the auth user for this manager before the SQL trigger was updated,
      // recover and finish linking cleanly when credentials and manager_id match.
      const { data: retryData } = await ephemeral.auth.signInWithPassword({
        email: syntheticEmail,
        password: cleanPassword,
      });
      if (
        retryData?.user?.id &&
        retryData.user.user_metadata?.manager_id === managerUid
      ) {
        friendUserId = retryData.user.id;
      } else {
        await ephemeral.auth.signOut({ scope: 'local' }).catch(() => {});
        throw new Error(
          `The username "${normalizedLogin}" is already taken. Try a different login username.`
        );
      }
    } else {
      throw new Error(formatSupabaseError(signUpErr, 'Could not create friend account.'));
    }
  } else {
    const friendUser = signUpData.user;
    if (!friendUser?.id) {
      throw new Error('Could not create friend account. Please try again.');
    }
    if (!signUpData.session) {
      throw new Error(
        'Instant friend accounts require "Confirm email" to be turned OFF in Supabase -> Authentication -> Providers -> Email.'
      );
    }
    friendUserId = friendUser.id;
  }

  // Register the friend's profile row using the ephemeral friend session
  try {
    await ephemeral.from('profiles').upsert(
      {
        id: friendUserId,
        username: cleanDisplayName,
        avatar_color: cleanColor,
        levels_created: 0,
      },
      { onConflict: 'id' }
    );
  } finally {
    await ephemeral.auth.signOut({ scope: 'local' }).catch(() => {});
  }

  // Link the new account to this manager (validated server-side by DB trigger against auth.users)
  const { data: inserted, error: insertErr } = await supabase
    .from('managed_accounts')
    .insert({
      id: friendUserId,
      manager_id: managerUid,
      login_username: normalizedLogin,
      display_name: cleanDisplayName,
      avatar_color: cleanColor,
      is_disabled: false,
    })
    .select('id, manager_id, login_username, display_name, avatar_color, is_disabled, created_at, updated_at')
    .single();

  if (insertErr) {
    const rawMsg = (insertErr.message || '').toLowerCase();
    if (rawMsg.includes('does not match managed login username')) {
      throw new Error(
        'SCHEMA_UPDATE_NEEDED: Please click "Copy Updated SQL Script" above and run it once in your Supabase SQL Editor, then click Create Friend Account again.'
      );
    }
    if (insertErr.code === '23505') {
      throw new Error(
        `The username "${normalizedLogin}" is already taken. Try a different login username.`
      );
    }
    throw new Error(formatSupabaseError(insertErr, 'Could not register friend account.'));
  }

  return rowToManagedAccount(inserted as ManagedAccountRow);
}

export async function updateManagedFriendAccount(
  managerUid: string,
  friendId: string,
  updates: {
    displayName?: string;
    avatarColor?: string;
    isDisabled?: boolean;
  }
): Promise<ManagedAccountRecord> {
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  const profilePayload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (updates.displayName !== undefined) {
    const cleanName = sanitizeUsername(updates.displayName);
    payload.display_name = cleanName;
    profilePayload.username = cleanName;
  }
  if (updates.avatarColor !== undefined) {
    const cleanColor = sanitizeColor(updates.avatarColor);
    payload.avatar_color = cleanColor;
    profilePayload.avatar_color = cleanColor;
  }
  if (updates.isDisabled !== undefined) {
    payload.is_disabled = Boolean(updates.isDisabled);
  }

  const { data, error } = await supabase
    .from('managed_accounts')
    .update(payload)
    .eq('id', friendId)
    .eq('manager_id', managerUid)
    .select('id, manager_id, login_username, display_name, avatar_color, is_disabled, created_at, updated_at')
    .single();

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to update friend account.'));
  }

  // Keep the friend's public profile display name / color in sync
  if (updates.displayName !== undefined || updates.avatarColor !== undefined) {
    await supabase.from('profiles').update(profilePayload).eq('id', friendId);
  }

  return rowToManagedAccount(data as ManagedAccountRow);
}

export async function removeManagedFriendAccount(
  managerUid: string,
  friendId: string,
  deleteTheirLevels: boolean
): Promise<void> {
  if (deleteTheirLevels) {
    const { error: delLevelsErr } = await supabase
      .from('levels')
      .delete()
      .eq('owner_id', friendId);
    if (delLevelsErr) {
      throw new Error(formatSupabaseError(delLevelsErr, 'Failed to delete friend levels.'));
    }
  }

  const { error } = await supabase
    .from('managed_accounts')
    .delete()
    .eq('id', friendId)
    .eq('manager_id', managerUid);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to remove friend account.'));
  }
}

export async function fetchManagedAccountLevels(friendIds: string[]): Promise<LevelRecord[]> {
  if (friendIds.length === 0) return [];
  const { data, error } = await supabase
    .from('levels')
    .select('*')
    .in('owner_id', friendIds)
    .order('updated_at', { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to load friend levels.'));
  }

  return ((data ?? []) as SupabaseLevelRow[]).map(rowToLevel);
}

export async function updateManagedLevelFlags(
  levelId: string,
  flags: { isPublic?: boolean; allowCollab?: boolean }
): Promise<void> {
  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };
  if (flags.isPublic !== undefined) payload.is_public = Boolean(flags.isPublic);
  if (flags.allowCollab !== undefined) payload.allow_collab = Boolean(flags.allowCollab);

  const { error } = await supabase.from('levels').update(payload).eq('id', levelId);
  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to update level settings.'));
  }
}
