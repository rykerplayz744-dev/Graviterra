import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AVATAR_COLORS,
  LevelRecord,
  ManagedAccountRecord,
  PlayerProfile,
} from '../types/game';
import { SUPABASE_SETUP_SQL, SUPABASE_URL } from '../lib/supabase';
import { deleteLevelById } from '../lib/levelService';
import {
  createManagedFriendAccount,
  fetchManagedAccountLevels,
  fetchManagedAccounts,
  normalizeLoginUsername,
  removeManagedFriendAccount,
  updateManagedFriendAccount,
  updateManagedLevelFlags,
} from '../lib/managedAccounts';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  Globe,
  Hammer,
  Loader2,
  Lock,
  PauseCircle,
  Pencil,
  Play,
  PlayCircle,
  RefreshCw,
  Shield,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

interface FriendAccountsModalProps {
  open: boolean;
  profile: PlayerProfile;
  noGpu: boolean;
  onClose: () => void;
  onOpenLevel: (level: LevelRecord, startInPlayMode: boolean) => void;
  onAccountsChanged: (accounts: ManagedAccountRecord[]) => void;
  onLevelsMutated?: () => void;
}

export const FriendAccountsModal: React.FC<FriendAccountsModalProps> = ({
  open,
  profile,
  noGpu,
  onClose,
  onOpenLevel,
  onAccountsChanged,
  onLevelsMutated,
}) => {
  const [accounts, setAccounts] = useState<ManagedAccountRecord[]>([]);
  const [friendLevels, setFriendLevels] = useState<LevelRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [missingTable, setMissingTable] = useState(false);
  const [schemaOutdated, setSchemaOutdated] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create form state
  const [showCreateForm, setShowCreateForm] = useState(true);
  const [newLoginUsername, setNewLoginUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [newColor, setNewColor] = useState<string>(AVATAR_COLORS[2]);
  const [creating, setCreating] = useState(false);

  // Per-account UI states
  const [expandedLevelsId, setExpandedLevelsId] = useState<string | null>(null);
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [editColor, setEditColor] = useState<string>(AVATAR_COLORS[0]);
  const [savingAccountId, setSavingAccountId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [deleteLevelsOnRemove, setDeleteLevelsOnRemove] = useState(true);
  const [busyLevelId, setBusyLevelId] = useState<string | null>(null);

  const onAccountsChangedRef = useRef(onAccountsChanged);
  const onLevelsMutatedRef = useRef(onLevelsMutated);
  useEffect(() => {
    onAccountsChangedRef.current = onAccountsChanged;
    onLevelsMutatedRef.current = onLevelsMutated;
  }, [onAccountsChanged, onLevelsMutated]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchManagedAccounts(profile.uid);
      setMissingTable(res.missingTable);
      if (!res.missingTable) setSchemaOutdated(false);
      setAccounts(res.accounts);
      onAccountsChangedRef.current(res.accounts);

      if (!res.missingTable && res.accounts.length > 0) {
        const levels = await fetchManagedAccountLevels(res.accounts.map((a) => a.id));
        setFriendLevels(levels);
      } else {
        setFriendLevels([]);
      }
      if (res.accounts.length > 0) {
        setShowCreateForm(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load friend accounts.');
    } finally {
      setLoading(false);
    }
  }, [profile.uid]);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setError(null);
    setConfirmRemoveId(null);
    setEditingAccountId(null);
    void loadData();
  }, [open, loadData]);

  if (!open) return null;

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      setError('Could not copy automatically — open supabase/schema.sql in the project files.');
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createManagedFriendAccount(profile.uid, {
        loginUsername: newLoginUsername,
        displayName: newDisplayName || newLoginUsername,
        password: newPassword,
        avatarColor: newColor,
      });
      const nextList = [created, ...accounts];
      setAccounts(nextList);
      onAccountsChanged(nextList);
      setNotice(
        `Friend account "${created.loginUsername}" created! They can sign in with username "${created.loginUsername}" and the password you set.`
      );
      setNewLoginUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setShowCreateForm(false);
      setSchemaOutdated(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not create friend account.';
      if (msg.startsWith('SCHEMA_UPDATE_NEEDED:')) {
        setSchemaOutdated(true);
        setError(msg.replace(/^SCHEMA_UPDATE_NEEDED:\s*/, ''));
      } else {
        setError(msg);
      }
    } finally {
      setCreating(false);
    }
  };

  const handleStartEdit = (acc: ManagedAccountRecord) => {
    setEditingAccountId(acc.id);
    setEditDisplayName(acc.displayName);
    setEditColor(acc.avatarColor);
    setConfirmRemoveId(null);
  };

  const handleSaveEdit = async (acc: ManagedAccountRecord) => {
    setSavingAccountId(acc.id);
    setError(null);
    try {
      const updated = await updateManagedFriendAccount(profile.uid, acc.id, {
        displayName: editDisplayName,
        avatarColor: editColor,
      });
      const nextList = accounts.map((a) => (a.id === acc.id ? updated : a));
      setAccounts(nextList);
      onAccountsChanged(nextList);
      setEditingAccountId(null);
      setNotice(`Updated ${updated.loginUsername}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update friend account.');
    } finally {
      setSavingAccountId(null);
    }
  };

  const handleToggleDisable = async (acc: ManagedAccountRecord) => {
    setSavingAccountId(acc.id);
    setError(null);
    try {
      const updated = await updateManagedFriendAccount(profile.uid, acc.id, {
        isDisabled: !acc.isDisabled,
      });
      const nextList = accounts.map((a) => (a.id === acc.id ? updated : a));
      setAccounts(nextList);
      onAccountsChanged(nextList);
      setNotice(
        updated.isDisabled
          ? `Paused "${updated.loginUsername}". They cannot sign in until you resume it.`
          : `Resumed "${updated.loginUsername}". They can sign in again.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change account status.');
    } finally {
      setSavingAccountId(null);
    }
  };

  const handleConfirmRemove = async (acc: ManagedAccountRecord) => {
    setSavingAccountId(acc.id);
    setError(null);
    try {
      await removeManagedFriendAccount(profile.uid, acc.id, deleteLevelsOnRemove);
      const nextList = accounts.filter((a) => a.id !== acc.id);
      setAccounts(nextList);
      onAccountsChanged(nextList);
      if (deleteLevelsOnRemove) {
        setFriendLevels((prev) => prev.filter((l) => l.ownerId !== acc.id));
        onLevelsMutatedRef.current?.();
      }
      setConfirmRemoveId(null);
      setNotice(
        deleteLevelsOnRemove
          ? `Removed "${acc.loginUsername}" and deleted their levels.`
          : `Removed "${acc.loginUsername}". Their access is now revoked.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove friend account.');
    } finally {
      setSavingAccountId(null);
    }
  };

  const handleToggleLevelPublic = async (lvl: LevelRecord) => {
    setBusyLevelId(lvl.id);
    setError(null);
    try {
      const nextPublic = !lvl.isPublic;
      await updateManagedLevelFlags(lvl.id, { isPublic: nextPublic });
      setFriendLevels((prev) =>
        prev.map((item) => (item.id === lvl.id ? { ...item, isPublic: nextPublic } : item))
      );
      onLevelsMutatedRef.current?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update level visibility.');
    } finally {
      setBusyLevelId(null);
    }
  };

  const handleToggleLevelCollab = async (lvl: LevelRecord) => {
    setBusyLevelId(lvl.id);
    setError(null);
    try {
      const nextCollab = !lvl.allowCollab;
      await updateManagedLevelFlags(lvl.id, { allowCollab: nextCollab });
      setFriendLevels((prev) =>
        prev.map((item) => (item.id === lvl.id ? { ...item, allowCollab: nextCollab } : item))
      );
      onLevelsMutatedRef.current?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update level edit permission.');
    } finally {
      setBusyLevelId(null);
    }
  };

  const handleDeleteFriendLevel = async (lvl: LevelRecord) => {
    setBusyLevelId(lvl.id);
    setError(null);
    try {
      await deleteLevelById(lvl.id);
      setFriendLevels((prev) => prev.filter((item) => item.id !== lvl.id));
      onLevelsMutatedRef.current?.();
      setNotice(`Deleted "${lvl.title}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete level.');
    } finally {
      setBusyLevelId(null);
    }
  };

  const normalizedPreview = normalizeLoginUsername(newLoginUsername);
  const supabaseProjectRef = SUPABASE_URL.match(/^https:\/\/([a-z0-9-]+)\.supabase\.co$/i)?.[1];
  const sqlEditorHref = supabaseProjectRef
    ? `https://supabase.com/dashboard/project/${supabaseProjectRef}/sql/new`
    : 'https://supabase.com/dashboard/projects';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 flex items-center justify-center p-4">
      <div
        className={`w-full max-w-3xl max-h-[88vh] rounded-2xl bg-slate-900 border border-slate-700/80 flex flex-col overflow-hidden ${
          noGpu ? '' : 'shadow-2xl'
        }`}
      >
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-800 flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Shield className="w-5 h-5 text-sky-400" />
              <h2 className="font-display text-lg font-bold text-white">Friend Accounts</h2>
              <span className="px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-[11px] font-mono-num text-sky-300">
                {accounts.length} managed
              </span>
            </div>
            <p className="text-xs text-slate-400 leading-relaxed">
              Create username logins for friends so they can play without using an email address.
              You can manage their accounts and edit or delete their levels, while they can never
              modify your levels.
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadData()}
              title="Refresh friend accounts"
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {(missingTable || schemaOutdated) && (
            <div className="p-4 rounded-xl bg-amber-950/75 border border-amber-400/45 text-xs text-amber-100 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-amber-200">
                    One-time Supabase SQL update needed for Friend Accounts
                  </div>
                  <p className="text-amber-100/85 leading-relaxed">
                    Run the updated SQL script in your Supabase SQL Editor once. It is completely
                    safe to re-run and keeps all of your existing accounts and levels untouched.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-amber-400/50 text-amber-200 font-semibold transition-colors cursor-pointer"
                >
                  {copiedSql ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedSql ? 'Copied SQL!' : 'Copy Updated SQL Script'}</span>
                </button>
                <a
                  href={sqlEditorHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-semibold transition-colors"
                >
                  <span>Open SQL Editor</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => void loadData()}
                  className="px-3 py-1.5 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold transition-colors cursor-pointer"
                >
                  Retry
                </button>
              </div>
            </div>
          )}

          {notice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-emerald-950/75 border border-emerald-500/40 text-xs text-emerald-200 flex items-center justify-between gap-3">
              <span>{notice}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                className="text-emerald-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {error && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-950/75 border border-rose-500/40 text-xs text-rose-200 flex items-center justify-between gap-3">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Create New Friend Account Section */}
          <div className="rounded-xl bg-slate-950/75 border border-slate-800 overflow-hidden">
            <button
              type="button"
              onClick={() => setShowCreateForm((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-slate-900/60 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <UserPlus className="w-4 h-4 text-emerald-400" />
                <span>Create New Friend Account</span>
              </div>
              {showCreateForm ? (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronRight className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {showCreateForm && (
              <form
                onSubmit={handleCreateAccount}
                className="px-4 pb-4 pt-1 border-t border-slate-800/80 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      Login Username (Fixed)
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      maxLength={24}
                      value={newLoginUsername}
                      onChange={(e) => setNewLoginUsername(e.target.value)}
                      placeholder="e.g. alex_1"
                      spellCheck={false}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                    <p className="mt-1 text-[11px] text-slate-400 font-mono-num">
                      {normalizedPreview
                        ? `Signs in with: ${normalizedPreview}`
                        : '3–24 chars: letters, numbers, _ or -'}
                    </p>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      In-Game Name
                    </label>
                    <input
                      type="text"
                      maxLength={24}
                      value={newDisplayName}
                      onChange={(e) => setNewDisplayName(e.target.value)}
                      placeholder="e.g. Alex"
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                    />
                    <p className="mt-1 text-[11px] text-slate-400">
                      Shown above their character (can be changed later)
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-start">
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Min 6 characters"
                        autoComplete="new-password"
                        className="w-full pl-3 pr-9 py-2 rounded-lg bg-slate-900 border border-slate-700 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        title={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                      Avatar Color
                    </label>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {AVATAR_COLORS.map((color) => (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setNewColor(color)}
                          className={`w-7 h-7 rounded-full border-2 transition-all cursor-pointer ${
                            newColor === color
                              ? 'border-white scale-110'
                              : 'border-transparent opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: color }}
                        />
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={creating || missingTable || !newLoginUsername.trim() || newPassword.length < 6}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {creating ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Creating...</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Create Friend Account</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>

          {/* Managed Accounts List */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-sky-400" />
                <span>Your Managed Friend Accounts</span>
              </h3>
              <span className="text-[11px] text-slate-500">
                Tip: Pause to temporarily block login; Remove permanently revokes a username.
              </span>
            </div>

            {loading ? (
              <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="w-4 h-4 animate-spin text-emerald-400" />
                <span>Loading friend accounts...</span>
              </div>
            ) : accounts.length === 0 ? (
              <div className="p-6 rounded-xl bg-slate-950/60 border border-slate-800 text-center text-xs text-slate-400">
                No friend accounts created yet. Create one above so a friend can sign in with just
                a username and password.
              </div>
            ) : (
              <div className="space-y-2.5">
                {accounts.map((acc) => {
                  const ownedLevels = friendLevels.filter((l) => l.ownerId === acc.id);
                  const isExpanded = expandedLevelsId === acc.id;
                  const isEditing = editingAccountId === acc.id;
                  const isRemoving = confirmRemoveId === acc.id;
                  const isBusy = savingAccountId === acc.id;

                  return (
                    <div
                      key={acc.id}
                      className={`rounded-xl border overflow-hidden ${
                        acc.isDisabled
                          ? 'bg-slate-950/50 border-amber-500/35'
                          : 'bg-slate-950/80 border-slate-800'
                      }`}
                    >
                      <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className="w-8 h-8 rounded-full border-2 border-white/25 shrink-0"
                            style={{ backgroundColor: acc.avatarColor }}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-bold text-white truncate">
                                {acc.displayName}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[11px] font-mono-num text-sky-300">
                                @{acc.loginUsername}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide ${
                                  acc.isDisabled
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35'
                                    : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                }`}
                              >
                                {acc.isDisabled ? 'Paused' : 'Active'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              {ownedLevels.length} {ownedLevels.length === 1 ? 'level' : 'levels'}{' '}
                              created
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedLevelsId((prev) => (prev === acc.id ? null : acc.id))
                            }
                            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              isExpanded
                                ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                            }`}
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5" />
                            )}
                            <span>Levels ({ownedLevels.length})</span>
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              isEditing ? setEditingAccountId(null) : handleStartEdit(acc)
                            }
                            title="Edit display name & color"
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleToggleDisable(acc)}
                            title={
                              acc.isDisabled
                                ? 'Resume account (allow sign-in)'
                                : 'Pause account (temporarily block sign-in)'
                            }
                            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              acc.isDisabled
                                ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-200 hover:bg-emerald-500/30'
                                : 'bg-amber-500/15 border-amber-400/35 text-amber-200 hover:bg-amber-500/25'
                            }`}
                          >
                            {acc.isDisabled ? (
                              <>
                                <PlayCircle className="w-3.5 h-3.5" />
                                <span>Resume</span>
                              </>
                            ) : (
                              <>
                                <PauseCircle className="w-3.5 h-3.5" />
                                <span>Pause</span>
                              </>
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              setConfirmRemoveId((prev) => (prev === acc.id ? null : acc.id));
                              setEditingAccountId(null);
                              setDeleteLevelsOnRemove(true);
                            }}
                            title="Remove friend account"
                            className="p-1.5 rounded-lg bg-slate-900 hover:bg-rose-950/80 border border-slate-800 hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Inline Edit Profile Drawer */}
                      {isEditing && (
                        <div className="px-4 py-3 bg-slate-900/80 border-t border-slate-800 flex flex-wrap items-end justify-between gap-3">
                          <div className="flex flex-wrap items-end gap-3">
                            <div>
                              <label className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                                Display Name
                              </label>
                              <input
                                type="text"
                                maxLength={24}
                                value={editDisplayName}
                                onChange={(e) => setEditDisplayName(e.target.value)}
                                className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-emerald-400"
                              />
                            </div>
                            <div className="flex items-center gap-1.5 pb-0.5">
                              {AVATAR_COLORS.map((color) => (
                                <button
                                  key={color}
                                  type="button"
                                  onClick={() => setEditColor(color)}
                                  className={`w-6 h-6 rounded-full border-2 cursor-pointer ${
                                    editColor === color ? 'border-white' : 'border-transparent opacity-75'
                                  }`}
                                  style={{ backgroundColor: color }}
                                />
                              ))}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingAccountId(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSaveEdit(acc)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold cursor-pointer"
                            >
                              Save
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Inline Remove Confirmation Drawer */}
                      {isRemoving && (
                        <div className="px-4 py-3 bg-rose-950/40 border-t border-rose-500/35 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="space-y-1">
                            <p className="font-semibold text-rose-200">
                              Remove @{acc.loginUsername}? Their sign-in access will be permanently
                              revoked.
                            </p>
                            {ownedLevels.length > 0 && (
                              <label className="flex items-center gap-2 text-rose-100/85 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={deleteLevelsOnRemove}
                                  onChange={(e) => setDeleteLevelsOnRemove(e.target.checked)}
                                  className="rounded border-rose-400 bg-slate-950 text-rose-500"
                                />
                                <span>
                                  Also delete their {ownedLevels.length}{' '}
                                  {ownedLevels.length === 1 ? 'level' : 'levels'}
                                </span>
                              </label>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveId(null)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleConfirmRemove(acc)}
                              className="px-3 py-1.5 rounded-lg bg-rose-500 hover:bg-rose-400 text-white font-bold cursor-pointer"
                            >
                              {isBusy ? 'Removing...' : 'Confirm Remove'}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Friend's Levels Drawer */}
                      {isExpanded && (
                        <div className="px-4 py-3 bg-slate-900/60 border-t border-slate-800 space-y-2">
                          {ownedLevels.length === 0 ? (
                            <p className="text-xs text-slate-400 py-1">
                              {acc.displayName} hasn&apos;t created any levels yet.
                            </p>
                          ) : (
                            ownedLevels.map((lvl) => {
                              const levelBusy = busyLevelId === lvl.id;
                              return (
                                <div
                                  key={lvl.id}
                                  className="p-2.5 rounded-lg bg-slate-950/90 border border-slate-800 flex flex-wrap items-center justify-between gap-2"
                                >
                                  <div className="min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="text-xs font-bold text-white truncate">
                                        {lvl.title}
                                      </span>
                                      <span className="text-[10px] font-mono-num text-slate-400">
                                        {lvl.isVertical ? `${lvl.height}h Tall` : `${lvl.width}w`}
                                      </span>
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                          lvl.isPublic
                                            ? 'bg-emerald-500/15 text-emerald-300'
                                            : 'bg-slate-800 text-slate-400'
                                        }`}
                                      >
                                        {lvl.isPublic ? 'Public' : 'Private'}
                                      </span>
                                    </div>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        onOpenLevel(lvl, true);
                                      }}
                                      className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[11px] font-bold cursor-pointer"
                                    >
                                      <Play className="w-3 h-3 fill-current" />
                                      <span>Play</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        onClose();
                                        onOpenLevel(lvl, false);
                                      }}
                                      className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-semibold cursor-pointer"
                                    >
                                      <Hammer className="w-3 h-3 text-sky-400" />
                                      <span>Edit</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={levelBusy}
                                      onClick={() => void handleToggleLevelPublic(lvl)}
                                      title={lvl.isPublic ? 'Make Private' : 'Make Public'}
                                      className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] cursor-pointer"
                                    >
                                      <Globe className="w-3 h-3 text-emerald-400" />
                                      <span>{lvl.isPublic ? 'Hide' : 'Publish'}</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={levelBusy}
                                      onClick={() => void handleToggleLevelCollab(lvl)}
                                      title={
                                        lvl.allowCollab
                                          ? 'Lock editing so others cannot edit'
                                          : 'Allow other players to edit'
                                      }
                                      className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                                    >
                                      {lvl.allowCollab ? (
                                        <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                                      ) : (
                                        <Lock className="w-3.5 h-3.5 text-amber-400" />
                                      )}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={levelBusy}
                                      onClick={() => void handleDeleteFriendLevel(lvl)}
                                      title="Delete this friend's level"
                                      className="p-1 rounded bg-slate-800 hover:bg-rose-950/90 text-slate-400 hover:text-rose-300 cursor-pointer"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
