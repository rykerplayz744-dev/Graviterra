import React, { useCallback, useEffect, useState } from 'react';
import {
  AVATAR_COLORS,
  LEVEL_HEIGHT,
  LEVEL_WIDTH,
  LevelRecord,
  LevelTheme,
  MAX_LEVEL_HEIGHT,
  MAX_LEVEL_WIDTH,
  MIN_LEVEL_HEIGHT,
  MIN_LEVEL_WIDTH,
  ManagedAccountRecord,
  PlayerProfile,
  VERTICAL_LEVEL_WIDTH,
  formatClearTime,
} from '../types/game';
import { LEVEL_TEMPLATES } from '../data/starterLevels';
import {
  formatSupabaseError,
  isMissingSchemaError,
  supabase,
  SUPABASE_SETUP_SQL,
} from '../lib/supabase';
import {
  createNewLevel,
  deleteLevelById,
  deleteLocalOfflineLevel,
  fetchMyLevels,
  fetchPublicLevels,
  getLevelById,
  importLevelsToSupabase,
  isLocalOnlyLevelId,
  readCachedMyLevels,
  readCachedPublicLevels,
  readLocalOfflineLevels,
  sanitizeLevelHeight,
  sanitizeLevelWidth,
  sanitizeTimeLimitSec,
  sanitizeTitle,
  saveLocalOfflineLevel,
  setLevelAllowCollab,
  updatePlayerProfile,
} from '../lib/levelService';
import {
  collectBrowserCachedLevels,
  fetchLevelsFromFirebase,
} from '../lib/firebaseImporter';
import { PerfMode } from '../lib/preferences';
import { GraviterraLogo } from './GraviterraLogo';
import { LevelThumbnail } from './LevelThumbnail';
import { FriendAccountsModal } from './FriendAccountsModal';
import {
  AlertTriangle,
  Check,
  Coins,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  HardDrive,
  Loader2,
  Lock,
  LogOut,
  MonitorOff,
  Play,
  Plus,
  RefreshCw,
  Shield,
  Timer,
  Trash2,
  Trophy,
  Unlock,
  User,
  Users,
  X,
} from 'lucide-react';

interface LobbyScreenProps {
  profile: PlayerProfile;
  managedAccountIds: string[];
  onManagedAccountsChange: (accounts: ManagedAccountRecord[]) => void;
  perfMode: PerfMode;
  needsSchemaSetup: boolean;
  onNeedsSchemaSetupChange: (val: boolean) => void;
  onChangePerfMode: (mode: PerfMode) => void;
  onProfileUpdate: (next: PlayerProfile) => void;
  onOpenLevel: (level: LevelRecord, startInPlayMode: boolean) => void;
}

const THEME_LABELS: Record<LevelTheme, string> = {
  meadow: 'Sunlit Meadow',
  sunset: 'Amber Sunset',
  twilight: 'Starlit Twilight',
  alpine: 'Alpine Peaks',
};

const LEVEL_LENGTH_OPTIONS: Array<{ size: number; horizontalLabel: string; verticalLabel: string }> = [
  { size: 32, horizontalLabel: 'Short (32w)', verticalLabel: 'Short (32h)' },
  { size: 64, horizontalLabel: 'Standard (64w)', verticalLabel: 'Standard (64h)' },
  { size: 128, horizontalLabel: 'Long (128w)', verticalLabel: 'Tall (128h)' },
  { size: 192, horizontalLabel: 'Huge (192w)', verticalLabel: 'Tower (192h)' },
  { size: 256, horizontalLabel: 'Epic (256w)', verticalLabel: 'Skyscraper (256h)' },
];

export const LobbyScreen: React.FC<LobbyScreenProps> = ({
  profile,
  managedAccountIds,
  onManagedAccountsChange,
  perfMode,
  needsSchemaSetup,
  onNeedsSchemaSetupChange,
  onChangePerfMode,
  onProfileUpdate,
  onOpenLevel,
}) => {
  const [activeTab, setActiveTab] = useState<'server' | 'mine'>('server');
  const [showFriendAccountsModal, setShowFriendAccountsModal] = useState(false);
  const [publicLevels, setPublicLevels] = useState<LevelRecord[]>([]);
  const [myLevels, setMyLevels] = useState<LevelRecord[]>([]);
  const [loadedMineOnce, setLoadedMineOnce] = useState(false);
  const [roomCounts, setRoomCounts] = useState<Record<string, number>>({});
  const [totalOnline, setTotalOnline] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedSql, setCopiedSql] = useState(false);

  // Join by level ID
  const [joinCode, setJoinCode] = useState('');
  const [joiningCode, setJoiningCode] = useState(false);

  // Create level modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newTitle, setNewTitle] = useState('Skyline Gravity Run');
  const [newTheme, setNewTheme] = useState<LevelTheme>('meadow');
  const [newWidth, setNewWidth] = useState<number>(LEVEL_WIDTH);
  const [newIsVertical, setNewIsVertical] = useState<boolean>(false);
  const [newTemplateId, setNewTemplateId] = useState<string>(LEVEL_TEMPLATES[0].id);
  const [newIsPublic, setNewIsPublic] = useState(true);
  const [newAllowCollab, setNewAllowCollab] = useState(true);
  const [newRequireAllCoins, setNewRequireAllCoins] = useState(false);
  const [newAllowDoubleJump, setNewAllowDoubleJump] = useState(false);
  const [newTimeLimitEnabled, setNewTimeLimitEnabled] = useState(false);
  const [newTimeLimitSec, setNewTimeLimitSec] = useState('30');
  const [creating, setCreating] = useState(false);

  // Profile modal state
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [editUsername, setEditUsername] = useState(profile.username);
  const [editColor, setEditColor] = useState(profile.avatarColor);
  const [savingProfile, setSavingProfile] = useState(false);

  // Firebase importer modal state
  const [showImportModal, setShowImportModal] = useState(false);
  const [includePublicFirebase, setIncludePublicFirebase] = useState(true);
  const [importingCloud, setImportingCloud] = useState(false);
  const [importingCache, setImportingCache] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingCollabId, setTogglingCollabId] = useState<string | null>(null);

  const buildStarterOfflineLevels = useCallback((): LevelRecord[] => {
    return LEVEL_TEMPLATES.map((tpl) => ({
      id: `local_starter_${tpl.id}`,
      title: `${tpl.name} (Offline Starter)`,
      theme: tpl.theme,
      width: LEVEL_WIDTH,
      height: LEVEL_HEIGHT,
      ownerId: profile.uid,
      ownerName: profile.username,
      isPublic: false,
      allowCollab: false,
      requireAllCoins: false,
      timeLimitSec: null,
      tiles: tpl.createTiles(),
      bgTiles: {},
      playCount: 0,
      bestTimeMs: null,
      bestTimePlayerId: null,
      bestTimePlayerName: null,
    }));
  }, [profile.uid, profile.username]);

  const applyOfflineFallback = useCallback(() => {
    const cachedPub = readCachedPublicLevels();
    const localOwn = readLocalOfflineLevels(profile.uid);
    const cachedMine = readCachedMyLevels(profile.uid);
    setPublicLevels(cachedPub.length > 0 ? cachedPub : buildStarterOfflineLevels());
    const mergedMine = [...localOwn, ...cachedMine.filter((c) => !localOwn.some((l) => l.id === c.id))];
    setMyLevels(mergedMine);
    setLoadedMineOnce(true);
  }, [buildStarterOfflineLevels, profile.uid]);

  const needsSchemaRef = React.useRef(needsSchemaSetup);
  needsSchemaRef.current = needsSchemaSetup;

  const loadTabLevels = useCallback(
    async (tab: 'server' | 'mine', forceRetry = false) => {
      setLoading(true);
      setError(null);

      if (needsSchemaRef.current && !forceRetry) {
        applyOfflineFallback();
        setLoading(false);
        return;
      }

      try {
        const localOwn = readLocalOfflineLevels(profile.uid);
        if (tab === 'server') {
          const pub = await fetchPublicLevels();
          setPublicLevels(pub);
        } else {
          const mine = await fetchMyLevels(profile.uid);
          setMyLevels([...localOwn, ...mine]);
          setLoadedMineOnce(true);
        }
        if (needsSchemaRef.current) {
          onNeedsSchemaSetupChange(false);
        }
      } catch (err) {
        if (isMissingSchemaError(err)) {
          onNeedsSchemaSetupChange(true);
          applyOfflineFallback();
        } else {
          setError(formatSupabaseError(err, 'Failed to load levels.'));
        }
      } finally {
        setLoading(false);
      }

      // Fetch live WebSocket server population (gracefully skipped on static Vercel deploy)
      try {
        const res = await fetch('/api/rooms');
        if (res.ok) {
          const json = (await res.json()) as {
            rooms?: Record<string, number>;
            totalOnline?: number;
          };
          if (json.rooms) setRoomCounts(json.rooms);
          if (typeof json.totalOnline === 'number') setTotalOnline(json.totalOnline);
        }
      } catch {
        // Running in static serverless mode
      }
    },
    [applyOfflineFallback, onNeedsSchemaSetupChange, profile.uid]
  );

  useEffect(() => {
    void loadTabLevels('server', false);
  }, [loadTabLevels]);

  const handleSwitchTab = (tab: 'server' | 'mine') => {
    setActiveTab(tab);
    if (tab === 'mine' && !loadedMineOnce) {
      void loadTabLevels('mine', false);
    }
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
      setCopiedSql(true);
      window.setTimeout(() => setCopiedSql(false), 2500);
    } catch {
      setError('Could not copy automatically — open supabase/schema.sql in the project files.');
    }
  };

  const handleImportFromFirebaseCloud = async () => {
    if (needsSchemaSetup) {
      setImportError('Run the one-time Supabase SQL setup script first so imported levels have a table to save into.');
      return;
    }
    setImportingCloud(true);
    setImportError(null);
    setImportStatus(null);
    try {
      const result = await fetchLevelsFromFirebase(includePublicFirebase);
      if (result.quotaExceeded) {
        setImportError(
          'Firebase Firestore is still at its daily quota limit (resets at midnight Pacific). Try "Import from Browser Cache" below right now, or click this button again after midnight!'
        );
        return;
      }
      if (result.levels.length === 0) {
        setImportStatus(
          `Signed in to Firebase (${result.firebaseEmail || 'Google account'}), but no levels were found.`
        );
        return;
      }
      const summary = await importLevelsToSupabase(profile, result.levels);
      if (summary.imported > 0) {
        onProfileUpdate({
          ...profile,
          levelsCreated: profile.levelsCreated + summary.imported,
        });
      }
      setImportStatus(
        `Imported ${summary.imported} level${summary.imported === 1 ? '' : 's'} into Supabase under your account (${profile.username})${
          summary.skipped > 0 ? ` (${summary.skipped} already existed)` : ''
        }${summary.failed > 0 ? ` (${summary.failed} skipped due to errors)` : ''}!`
      );
      setLoadedMineOnce(false);
      await loadTabLevels(activeTab, true);
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setImportError('Google sign-in popup was closed. Click again when ready.');
      } else {
        setImportError(err instanceof Error ? err.message : 'Failed to import levels from Firebase.');
      }
    } finally {
      setImportingCloud(false);
    }
  };

  const handleImportFromBrowserCache = async () => {
    if (needsSchemaSetup) {
      setImportError('Run the one-time Supabase SQL setup script first so imported levels have a table to save into.');
      return;
    }
    setImportingCache(true);
    setImportError(null);
    setImportStatus(null);
    try {
      const cached = collectBrowserCachedLevels();
      if (cached.length === 0) {
        setImportStatus(
          'No cached Firebase levels were found in this browser. Once Firebase resets at midnight Pacific, use "Import from Firebase Cloud" above!'
        );
        return;
      }
      const summary = await importLevelsToSupabase(profile, cached);
      if (summary.imported > 0) {
        onProfileUpdate({
          ...profile,
          levelsCreated: profile.levelsCreated + summary.imported,
        });
      }
      setImportStatus(
        `Copied ${summary.imported} cached level${summary.imported === 1 ? '' : 's'} into Supabase under your account (${profile.username})${
          summary.skipped > 0 ? ` (${summary.skipped} already existed)` : ''
        }!`
      );
      setLoadedMineOnce(false);
      await loadTabLevels(activeTab, true);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import cached levels.');
    } finally {
      setImportingCache(false);
    }
  };

  const handleCreateLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    const tpl = LEVEL_TEMPLATES.find((t) => t.id === newTemplateId) ?? LEVEL_TEMPLATES[0];
    const isVertical = newIsVertical;
    const cleanWidth = isVertical ? VERTICAL_LEVEL_WIDTH : sanitizeLevelWidth(newWidth);
    const cleanHeight = isVertical ? sanitizeLevelHeight(newWidth, true) : LEVEL_HEIGHT;
    const starterTiles = isVertical ? tpl.createVerticalTiles(cleanHeight) : tpl.createTiles();
    const cleanTimeLimit = newTimeLimitEnabled
      ? sanitizeTimeLimitSec(newTimeLimitSec) ?? 30
      : null;

    const createLocalFallbackLevel = (): LevelRecord => {
      const localLevel: LevelRecord = {
        id: `local_${Date.now().toString(36)}`,
        title: sanitizeTitle(newTitle),
        theme: newTheme,
        width: cleanWidth,
        height: cleanHeight,
        isVertical,
        ownerId: profile.uid,
        ownerName: profile.username,
        isPublic: false,
        allowCollab: false,
        requireAllCoins: newRequireAllCoins,
        allowDoubleJump: newAllowDoubleJump,
        timeLimitSec: cleanTimeLimit,
        tiles: starterTiles,
        bgTiles: {},
        playCount: 0,
        bestTimeMs: null,
        bestTimePlayerId: null,
        bestTimePlayerName: null,
      };
      saveLocalOfflineLevel(profile.uid, localLevel);
      setMyLevels((prev) => [localLevel, ...prev]);
      return localLevel;
    };

    try {
      if (needsSchemaSetup) {
        const localCreated = createLocalFallbackLevel();
        setShowCreateModal(false);
        onOpenLevel(localCreated, false);
        return;
      }
      const created = await createNewLevel({
        owner: profile,
        title: newTitle,
        theme: newTheme,
        width: cleanWidth,
        height: cleanHeight,
        isVertical,
        isPublic: newIsPublic,
        allowCollab: newAllowCollab,
        requireAllCoins: newRequireAllCoins,
        allowDoubleJump: newAllowDoubleJump,
        timeLimitSec: cleanTimeLimit,
        tiles: starterTiles,
      });
      onProfileUpdate({
        ...profile,
        levelsCreated: profile.levelsCreated + 1,
      });
      setShowCreateModal(false);
      onOpenLevel(created, false);
    } catch (err) {
      if (isMissingSchemaError(err)) {
        onNeedsSchemaSetupChange(true);
        const localCreated = createLocalFallbackLevel();
        setShowCreateModal(false);
        onOpenLevel(localCreated, false);
      } else {
        setError(formatSupabaseError(err, 'Could not create level.'));
      }
    } finally {
      setCreating(false);
    }
  };

  const handleJoinByCode = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = joinCode.trim();
    if (!cleaned) return;
    setJoiningCode(true);
    setError(null);
    try {
      const found = await getLevelById(cleaned);
      if (!found) {
        setError('No level found with that ID, or it is private.');
      } else {
        onOpenLevel(found, false);
      }
    } catch (err) {
      setError(formatSupabaseError(err, 'Could not open that level ID.'));
    } finally {
      setJoiningCode(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      const updated = await updatePlayerProfile(profile.uid, editUsername, editColor);
      onProfileUpdate({
        ...profile,
        username: updated.username,
        avatarColor: updated.avatarColor,
      });
      setShowProfileModal(false);
    } catch (err) {
      setError(formatSupabaseError(err, 'Failed to update profile.'));
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDelete = async (e: React.MouseEvent, levelId: string) => {
    e.stopPropagation();
    setDeletingId(levelId);
    try {
      if (isLocalOnlyLevelId(levelId)) {
        deleteLocalOfflineLevel(profile.uid, levelId);
      } else {
        await deleteLevelById(levelId);
      }
      setMyLevels((prev) => prev.filter((l) => l.id !== levelId));
      setPublicLevels((prev) => prev.filter((l) => l.id !== levelId));
    } catch (err) {
      setError(formatSupabaseError(err, 'Failed to delete level.'));
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleCollab = async (e: React.MouseEvent, lvl: LevelRecord) => {
    e.stopPropagation();
    if (isLocalOnlyLevelId(lvl.id)) return;
    const nextAllow = !lvl.allowCollab;
    setTogglingCollabId(lvl.id);
    try {
      await setLevelAllowCollab(lvl.id, nextAllow);
      const patch = (list: LevelRecord[]) =>
        list.map((item) => (item.id === lvl.id ? { ...item, allowCollab: nextAllow } : item));
      setMyLevels(patch);
      setPublicLevels(patch);
    } catch (err) {
      setError(formatSupabaseError(err, 'Could not update editing permission.'));
    } finally {
      setTogglingCollabId(null);
    }
  };

  const displayedLevels = activeTab === 'server' ? publicLevels : myLevels;

  return (
    <div className="w-full h-full flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
      {/* Clean 3-Zone Top Bar */}
      <header className="shrink-0 flex items-center justify-between gap-8 px-6 py-4 border-b border-slate-800/90 bg-slate-950">
        <GraviterraLogo size="sm" />

        <nav className="flex items-center gap-6 text-sm font-medium">
          <button
            type="button"
            onClick={() => handleSwitchTab('server')}
            className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'server'
                ? 'text-white border-b-2 border-emerald-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Server Worlds
          </button>
          <button
            type="button"
            onClick={() => handleSwitchTab('mine')}
            className={`pb-0.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'mine'
                ? 'text-white border-b-2 border-emerald-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            My Levels
          </button>
          <button
            type="button"
            onClick={() => {
              setEditUsername(profile.username);
              setEditColor(profile.avatarColor);
              setShowProfileModal(true);
            }}
            className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span
              className="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/25"
              style={{ backgroundColor: profile.avatarColor }}
            />
            <span>{profile.username}</span>
          </button>
        </nav>

        <div className="shrink-0 flex items-center gap-2.5">
          {!profile.isManagedAccount && (
            <>
              <button
                type="button"
                onClick={() => setShowFriendAccountsModal(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-sky-500/40 text-sky-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Shield className="w-3.5 h-3.5 text-sky-400" />
                <span>Friend Accounts</span>
                {managedAccountIds.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-sky-500/20 text-sky-300 font-mono-num text-[10px]">
                    {managedAccountIds.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  setImportError(null);
                  setImportStatus(null);
                  setShowImportModal(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                <span>Import from Firebase</span>
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Create Level</span>
          </button>
        </div>
      </header>

      {/* Main Scrollable Content */}
      <main className="flex-1 overflow-y-auto px-6 py-8">
        <div className="max-w-6xl mx-auto space-y-8">
          {/* Sub-header & Room Code Join Bar */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-800/80 pb-6">
            <div className="space-y-1.5">
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">
                {activeTab === 'server' ? 'Shared Server Levels' : 'Your Created Levels'}
              </h1>
              <p className="text-sm text-slate-400 flex flex-wrap items-center gap-2">
                <span>
                  {activeTab === 'server'
                    ? 'Jump into any world to playtest or build together in real time.'
                    : 'Manage, edit, and share your custom gravity-bending courses.'}
                </span>
                {totalOnline > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-num text-emerald-400">
                      {totalOnline} active on server
                    </span>
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={perfMode === 'low'}
                onClick={() => onChangePerfMode(perfMode === 'low' ? 'standard' : 'low')}
                title="Half-res 2D canvas and 30fps cap for older PCs"
                className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  perfMode === 'low'
                    ? 'bg-emerald-950/70 border-emerald-400/60 text-emerald-300'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>Low-End PC: {perfMode === 'low' ? 'ON' : 'OFF'}</span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={perfMode === 'nogpu'}
                onClick={() => onChangePerfMode(perfMode === 'nogpu' ? 'standard' : 'nogpu')}
                title="Pure CPU HTML rendering with zero WebGL and zero canvas GPU usage"
                className={`flex items-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  perfMode === 'nogpu'
                    ? 'bg-amber-950/80 border-amber-400/60 text-amber-300'
                    : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white hover:border-slate-700'
                }`}
              >
                <MonitorOff className="w-3.5 h-3.5" />
                <span>No GPU Mode: {perfMode === 'nogpu' ? 'ON' : 'OFF'}</span>
              </button>
              <form onSubmit={handleJoinByCode} className="flex items-center gap-2">
                <input
                  type="text"
                  value={joinCode}
                  onChange={(e) => setJoinCode(e.target.value)}
                  placeholder="Join by Level ID..."
                  className="w-44 sm:w-52 px-3 py-2 text-sm rounded-lg bg-slate-900 border border-slate-800 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
                <button
                  type="submit"
                  disabled={joiningCode || !joinCode.trim()}
                  className="px-3.5 py-2 text-sm font-medium rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {joiningCode ? 'Joining...' : 'Join'}
                </button>
              </form>
              <button
                type="button"
                onClick={() => void loadTabLevels(activeTab, true)}
                title="Refresh levels"
                className="p-2 rounded-lg bg-slate-900 border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {needsSchemaSetup && (
            <div className="px-4 py-4 rounded-xl bg-amber-950/75 border border-amber-400/40 text-sm text-amber-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-amber-200">
                    One-time Supabase SQL setup needed
                  </div>
                  <p className="text-xs text-amber-100/85 leading-relaxed">
                    Click &ldquo;Copy SQL Setup Script&rdquo;, paste it into your Supabase SQL Editor, click
                    <strong> Run</strong>, and then click <strong>Retry Connection</strong>.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopySql()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-amber-400/50 text-amber-200 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {copiedSql ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedSql ? 'Copied SQL!' : 'Copy SQL Setup Script'}</span>
                </button>
                <a
                  href="https://supabase.com/dashboard/project/pzpjyobuigtcfiuzdszi/sql/new"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors"
                >
                  <span>Open SQL Editor</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => void loadTabLevels(activeTab, true)}
                  className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-semibold transition-colors cursor-pointer"
                >
                  Retry Connection
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="px-4 py-3 rounded-lg bg-rose-950/70 border border-rose-500/40 text-sm text-rose-200 flex items-center justify-between gap-4">
              <span>{error}</span>
              <button
                type="button"
                onClick={() => setError(null)}
                className="text-rose-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Level Grid */}
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-emerald-400" />
              <span className="text-sm">Loading server worlds...</span>
            </div>
          ) : displayedLevels.length === 0 ? (
            <div className="py-16 px-6 rounded-xl bg-slate-900/70 border border-slate-800 text-center space-y-4">
              <h2 className="font-display text-xl font-bold text-white">
                {activeTab === 'server'
                  ? 'Be the first to publish a world on this server'
                  : 'You have not created a level yet'}
              </h2>
              <p className="text-sm text-slate-400 max-w-md mx-auto">
                Start with the Gravity Meadow Showcase template or a clean collaborative canvas,
                and invite friends to build and playtest live.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-semibold transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Level</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {displayedLevels.map((lvl) => {
                const onlineCount = roomCounts[lvl.id] || 0;
                const tileCount =
                  Object.keys(lvl.tiles).length +
                  Object.keys(lvl.bgTiles ?? {}).length +
                  Object.keys(lvl.fgTiles ?? {}).length;
                const isManagedFriendLevel = managedAccountIds.includes(lvl.ownerId);
                const isOwner = lvl.ownerId === profile.uid || isManagedFriendLevel;
                const isManagersOwnLevel = Boolean(
                  profile.isManagedAccount &&
                    profile.managerId &&
                    lvl.ownerId === profile.managerId
                );
                const canEdit =
                  !isManagersOwnLevel && (isOwner || (lvl.isPublic && lvl.allowCollab));

                return (
                  <article
                    key={lvl.id}
                    className="group rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-600 overflow-hidden transition-colors flex flex-col"
                  >
                    <div
                      onClick={() => onOpenLevel(lvl, true)}
                      className="relative cursor-pointer overflow-hidden border-b border-slate-800"
                    >
                      <LevelThumbnail
                        tiles={lvl.tiles}
                        bgTiles={lvl.bgTiles}
                        fgTiles={lvl.fgTiles}
                        theme={lvl.theme}
                        perfMode={perfMode}
                      />
                      <div className="absolute inset-0 bg-slate-950/0 group-hover:bg-slate-950/25 transition-colors flex items-center justify-center">
                        <span className="opacity-0 group-hover:opacity-100 transition-opacity px-3.5 py-1.5 rounded-lg bg-slate-950/90 text-white text-xs font-semibold flex items-center gap-1.5">
                          <Play className="w-3.5 h-3.5 fill-current text-emerald-400" />
                          <span>Enter World</span>
                        </span>
                      </div>
                    </div>

                    <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <h3 className="font-display text-base font-bold text-white truncate">
                              {lvl.title}
                            </h3>
                            {isManagedFriendLevel && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-400/35 text-[10px] font-semibold text-sky-300 shrink-0">
                                Managed
                              </span>
                            )}
                          </div>
                          {onlineCount > 0 && (
                            <span className="text-xs font-mono-num text-emerald-400 shrink-0 flex items-center gap-1">
                              <Users className="w-3.5 h-3.5" />
                              {onlineCount}
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-num">
                          <span>By {lvl.ownerName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{THEME_LABELS[lvl.theme]}</span>
                          <span aria-hidden="true">·</span>
                          <span className={lvl.isVertical ? 'text-cyan-300' : undefined}>
                            {lvl.isVertical ? `${lvl.height}h Tall` : `${lvl.width}w`}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{tileCount} blocks</span>
                          <span aria-hidden="true">·</span>
                          <span>{lvl.allowCollab ? 'Others can edit' : 'Creator edit only'}</span>
                          {lvl.requireAllCoins && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-amber-300">
                                <Coins className="w-3 h-3" />
                                All coins
                              </span>
                            </>
                          )}
                          {lvl.allowDoubleJump && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-sky-300">Double jump</span>
                            </>
                          )}
                          {lvl.timeLimitSec != null && lvl.timeLimitSec > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-rose-300">
                                <Timer className="w-3 h-3" />
                                {lvl.timeLimitSec}s limit
                              </span>
                            </>
                          )}
                        </div>
                        <div className="pt-1 text-xs font-mono-num flex items-center gap-1.5">
                          <Trophy
                            className={`w-3.5 h-3.5 shrink-0 ${
                              lvl.bestTimeMs != null ? 'text-amber-400' : 'text-slate-600'
                            }`}
                          />
                          {lvl.bestTimeMs != null ? (
                            <span className="text-slate-300 truncate">
                              Fastest:{' '}
                              <span className="text-amber-300 font-semibold">
                                {formatClearTime(lvl.bestTimeMs)}
                              </span>{' '}
                              by{' '}
                              <span className="text-white font-semibold">
                                {lvl.bestTimePlayerName || 'Explorer'}
                              </span>
                            </span>
                          ) : (
                            <span className="text-slate-500">Hasn&apos;t been beaten yet</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80">
                        {isOwner && !isLocalOnlyLevelId(lvl.id) && (
                          <button
                            type="button"
                            role="switch"
                            aria-checked={lvl.allowCollab}
                            disabled={togglingCollabId === lvl.id}
                            onClick={(e) => void handleToggleCollab(e, lvl)}
                            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer ${
                              lvl.allowCollab
                                ? 'bg-emerald-950/60 border-emerald-400/40 text-emerald-300 hover:bg-emerald-950'
                                : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                            }`}
                          >
                            <span className="flex items-center gap-1.5">
                              {lvl.allowCollab ? (
                                <Unlock className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5 text-amber-400" />
                              )}
                              <span>Others Can Edit</span>
                            </span>
                            <span className="font-mono-num">
                              {togglingCollabId === lvl.id
                                ? '...'
                                : lvl.allowCollab
                                ? 'ON'
                                : 'OFF'}
                            </span>
                          </button>
                        )}
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenLevel(lvl, true)}
                            className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Play</span>
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => onOpenLevel(lvl, false)}
                              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                            >
                              <span>{isOwner ? 'Edit' : 'Co-Build'}</span>
                            </button>
                          )}
                          {isOwner && (
                            <button
                              type="button"
                              onClick={(e) => void handleDelete(e, lvl.id)}
                              disabled={deletingId === lvl.id}
                              title="Delete level"
                              className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors cursor-pointer"
                            >
                              {deletingId === lvl.id ? (
                                <Loader2 className="w-4 h-4 animate-spin" />
                              ) : (
                                <Trash2 className="w-4 h-4" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Create Level Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-bold text-white">Create New Level</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateLevel} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Level Title</label>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Starting Template</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {LEVEL_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => {
                        setNewTemplateId(tpl.id);
                        setNewTheme(tpl.theme);
                      }}
                      className={`text-left p-3 rounded-lg border transition-colors cursor-pointer ${
                        newTemplateId === tpl.id
                          ? 'bg-slate-800 border-emerald-400 text-white'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-sm font-semibold">{tpl.name}</div>
                      <div className="text-xs text-slate-400 mt-0.5 leading-snug">
                        {tpl.description}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">World Sky Theme</label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(Object.keys(THEME_LABELS) as LevelTheme[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setNewTheme(t)}
                      className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                        newTheme === t
                          ? 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                          : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      {THEME_LABELS[t].split(' ')[1] || THEME_LABELS[t]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={newIsVertical}
                      onChange={(e) => setNewIsVertical(e.target.checked)}
                      className="accent-cyan-400 w-4 h-4"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Tall Vertical Level (Height Mode)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Turns level length into level height for towering climbs. Cannot be changed after creating the level.
                      </div>
                    </div>
                  </div>
                  <span className="shrink-0 px-2 py-0.5 rounded bg-slate-900 border border-slate-700 text-[10px] font-semibold text-slate-300">
                    {newIsVertical ? 'Vertical' : 'Horizontal'}
                  </span>
                </label>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-300">
                      {newIsVertical
                        ? `Level Height (${MIN_LEVEL_HEIGHT}–${MAX_LEVEL_HEIGHT} blocks)`
                        : `Level Length (${MIN_LEVEL_WIDTH}–${MAX_LEVEL_WIDTH} blocks)`}
                    </label>
                    <span
                      className={`text-xs font-mono-num ${
                        newIsVertical ? 'text-cyan-300' : 'text-emerald-300'
                      }`}
                    >
                      {newIsVertical
                        ? `${sanitizeLevelHeight(newWidth, true)}h`
                        : `${sanitizeLevelWidth(newWidth)}w`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {LEVEL_LENGTH_OPTIONS.map((opt) => {
                      const active = newIsVertical
                        ? sanitizeLevelHeight(newWidth, true) === opt.size
                        : sanitizeLevelWidth(newWidth) === opt.size;
                      return (
                        <button
                          key={opt.size}
                          type="button"
                          onClick={() => setNewWidth(opt.size)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                            active
                              ? newIsVertical
                                ? 'bg-cyan-400/15 border-cyan-400 text-cyan-300'
                                : 'bg-emerald-400/15 border-emerald-400 text-emerald-300'
                              : 'bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          {newIsVertical ? opt.verticalLabel : opt.horizontalLabel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <div className="flex flex-col sm:flex-row gap-3">
                  <label className="flex-1 flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newIsPublic}
                      onChange={(e) => setNewIsPublic(e.target.checked)}
                      className="accent-emerald-400 w-4 h-4"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">Public on Server</div>
                      <div className="text-[11px] text-slate-400">List in shared lobby</div>
                    </div>
                  </label>

                  <label className="flex-1 flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newAllowCollab}
                      onChange={(e) => setNewAllowCollab(e.target.checked)}
                      className="accent-emerald-400 w-4 h-4"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">Allow Others to Edit</div>
                      <div className="text-[11px] text-slate-400">
                        When off, only you can edit blocks
                      </div>
                    </div>
                  </label>
                </div>

                <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newRequireAllCoins}
                    onChange={(e) => setNewRequireAllCoins(e.target.checked)}
                    className="accent-amber-400 w-4 h-4"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Require All Coins to Finish
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Goal stays locked until every Star Coin in the level is collected
                    </div>
                  </div>
                </label>

                <label className="flex items-center gap-2.5 p-3 rounded-lg bg-slate-950 border border-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newAllowDoubleJump}
                    onChange={(e) => setNewAllowDoubleJump(e.target.checked)}
                    className="accent-sky-400 w-4 h-4"
                  />
                  <div>
                    <div className="text-xs font-semibold text-white">
                      Enable Double Jump
                    </div>
                    <div className="text-[11px] text-slate-400">
                      Players can jump a second time in mid-air across any gravity direction
                    </div>
                  </div>
                </label>

                <div className="p-3 rounded-lg bg-slate-950 border border-slate-800 space-y-2.5">
                  <label className="flex items-center gap-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newTimeLimitEnabled}
                      onChange={(e) => setNewTimeLimitEnabled(e.target.checked)}
                      className="accent-rose-400 w-4 h-4"
                    />
                    <div>
                      <div className="text-xs font-semibold text-white">
                        Time Limit (Reach Goal Before Time Runs Out)
                      </div>
                      <div className="text-[11px] text-slate-400">
                        Players lose if they do not finish within the set time
                      </div>
                    </div>
                  </label>
                  {newTimeLimitEnabled && (
                    <div className="pl-6 flex items-center gap-2 flex-wrap">
                      <input
                        type="number"
                        min={5}
                        max={3600}
                        required
                        value={newTimeLimitSec}
                        onChange={(e) => setNewTimeLimitSec(e.target.value)}
                        className="w-24 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-sm font-mono-num text-white focus:outline-none focus:border-rose-400"
                      />
                      <span className="text-xs text-slate-400">seconds</span>
                      {[15, 30, 60, 120].map((sec) => (
                        <button
                          key={sec}
                          type="button"
                          onClick={() => setNewTimeLimitSec(String(sec))}
                          className={`px-2 py-1 rounded-md text-[11px] font-mono-num font-semibold border transition-colors cursor-pointer ${
                            Number(newTimeLimitSec) === sec
                              ? 'bg-rose-500/20 border-rose-400 text-rose-200'
                              : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          {sec}s
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="flex items-center gap-2 px-5 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-semibold disabled:opacity-50 cursor-pointer"
                >
                  {creating && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Create & Open Editor</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Player Profile Modal */}
      {showProfileModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <User className="w-5 h-5 text-emerald-400" />
                <h2 className="font-display text-xl font-bold text-white">Player Profile</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowProfileModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProfile} className="space-y-4">
              {profile.isManagedAccount && profile.loginUsername && (
                <div className="px-3 py-2 rounded-lg bg-sky-950/60 border border-sky-500/35 text-xs text-sky-200 flex items-center justify-between gap-2">
                  <span>Friend Account Login</span>
                  <span className="font-mono-num font-bold text-white">
                    @{profile.loginUsername}
                  </span>
                </div>
              )}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">Display Handle</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={24}
                  value={editUsername}
                  onChange={(e) => setEditUsername(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white focus:outline-none focus:border-emerald-400"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-300">Explorer Tunic Color</label>
                <div className="flex flex-wrap gap-2.5">
                  {AVATAR_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => setEditColor(color)}
                      className={`w-9 h-9 rounded-lg flex items-center justify-center border-2 transition-transform cursor-pointer ${
                        editColor === color
                          ? 'border-white scale-110'
                          : 'border-transparent hover:scale-105'
                      }`}
                      style={{ backgroundColor: color }}
                    >
                      {editColor === color && <Check className="w-4 h-4 text-slate-950" />}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => void supabase.auth.signOut()}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-rose-300 hover:bg-rose-950/60 transition-colors cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign Out</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProfileModal(false)}
                    className="px-4 py-2 rounded-lg text-sm font-medium text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="px-4 py-2 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-sm font-semibold disabled:opacity-50 cursor-pointer"
                  >
                    {savingProfile ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Levels from Firebase Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Download className="w-5 h-5 text-amber-400" />
                <h2 className="font-display text-xl font-bold text-white">
                  Import Levels from Firebase
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              Copy all your existing Graviterra levels (blocks, background walls, themes, settings,
              and fastest clear records) from Firebase into Supabase. Every imported level is
              automatically owned by <strong className="text-white">{profile.username}</strong> so
              you have full edit, settings, and delete control.
            </p>

            <div className="space-y-3">
              {/* Option 1: Direct from Firebase Cloud */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
                <div>
                  <div className="text-sm font-semibold text-white">
                    1. Import from Firebase Cloud Account
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Sign in with your old Google/Firebase account to pull all saved levels once
                    Firestore&apos;s daily quota resets (midnight Pacific).
                  </p>
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePublicFirebase}
                    onChange={(e) => setIncludePublicFirebase(e.target.checked)}
                    className="accent-emerald-400 w-4 h-4"
                  />
                  <span>Also copy all public server levels from Firebase</span>
                </label>
                <button
                  type="button"
                  disabled={importingCloud || importingCache}
                  onClick={() => void handleImportFromFirebaseCloud()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {importingCloud ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Importing from Firebase...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Sign into Firebase &amp; Copy Levels</span>
                    </>
                  )}
                </button>
              </div>

              {/* Option 2: Instant from Browser Cache */}
              <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-2.5">
                <div>
                  <div className="text-sm font-semibold text-white">
                    2. Import from Browser Cache (Works Right Now)
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Copies any levels previously cached or saved locally in this browser—even while
                    Firebase&apos;s quota is locked.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={importingCloud || importingCache}
                  onClick={() => void handleImportFromBrowserCache()}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {importingCache ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Copying cached levels...</span>
                    </>
                  ) : (
                    <>
                      <HardDrive className="w-4 h-4 text-sky-400" />
                      <span>Copy Browser-Cached Levels</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {importStatus && (
              <div className="px-3.5 py-2.5 rounded-lg bg-emerald-950/75 border border-emerald-500/40 text-xs text-emerald-200 leading-relaxed">
                {importStatus}
              </div>
            )}

            {importError && (
              <div className="px-3.5 py-2.5 rounded-lg bg-amber-950/75 border border-amber-500/40 text-xs text-amber-200 leading-relaxed">
                {importError}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-lg text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {!profile.isManagedAccount && (
        <FriendAccountsModal
          open={showFriendAccountsModal}
          profile={profile}
          noGpu={perfMode === 'nogpu'}
          onClose={() => setShowFriendAccountsModal(false)}
          onOpenLevel={onOpenLevel}
          onAccountsChanged={onManagedAccountsChange}
          onLevelsMutated={() => void loadTabLevels(activeTab, false)}
        />
      )}
    </div>
  );
};
