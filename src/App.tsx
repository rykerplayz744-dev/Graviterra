import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { formatSupabaseError, isMissingSchemaError, supabase } from './lib/supabase';
import {
  buildFallbackProfileFromUser,
  ensureUserAccount,
  getLevelById,
} from './lib/levelService';
import {
  fetchManagedAccounts,
  verifyManagedAccountStatus,
} from './lib/managedAccounts';
import { PerfMode, readPerfModeCookie, writePerfModeCookie } from './lib/preferences';
import {
  LevelDoorTarget,
  LevelRecord,
  ManagedAccountRecord,
  PlayerProfile,
} from './types/game';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { GameWorkspace } from './components/GameWorkspace';
import { AdminMenuModal } from './components/AdminMenuModal';
import { Loader2 } from 'lucide-react';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [managedAccountIds, setManagedAccountIds] = useState<string[]>([]);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [needsSchemaSetup, setNeedsSchemaSetup] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [perfMode, setPerfMode] = useState<PerfMode>(() => readPerfModeCookie());

  const [activeLevel, setActiveLevel] = useState<LevelRecord | null>(null);
  const [startPlayMode, setStartPlayMode] = useState<boolean>(false);
  const [warpNonce, setWarpNonce] = useState<number>(0);

  // Admin Menu state (opened with Right Control)
  const [adminMenuOpen, setAdminMenuOpen] = useState(false);
  const [squirtGunEnabled, setSquirtGunEnabled] = useState(false);
  const [grappleGunEnabled, setGrappleGunEnabled] = useState(false);
  const [ignoreTimeLimit, setIgnoreTimeLimit] = useState(false);
  const [activeDoorTarget, setActiveDoorTarget] = useState<LevelDoorTarget | null>(null);
  const equipLevelDoorHandlerRef = useRef<((level: LevelRecord) => void) | null>(null);

  const handleToggleSquirtGun = useCallback((enabled: boolean) => {
    setSquirtGunEnabled(enabled);
    if (enabled) setGrappleGunEnabled(false);
  }, []);

  const handleToggleGrappleGun = useCallback((enabled: boolean) => {
    setGrappleGunEnabled(enabled);
    if (enabled) setSquirtGunEnabled(false);
  }, []);

  const handleChangePerfMode = (next: PerfMode) => {
    setPerfMode(next);
    writePerfModeCookie(next);
  };

  useEffect(() => {
    let mounted = true;

    void supabase.auth.getSession().then(({ data }) => {
      if (!mounted) return;
      setUser(data.session?.user ?? null);
      setAuthReady(true);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setProfile(null);
        setManagedAccountIds([]);
        setActiveLevel(null);
        setNeedsSchemaSetup(false);
        setAdminMenuOpen(false);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Global Right-Ctrl shortcut to toggle the Admin Menu (and Escape to close it)
  useEffect(() => {
    if (!user || !profile) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const isRightCtrl =
        e.code === 'ControlRight' || (e.key === 'Control' && e.location === 2);
      if (isRightCtrl && !e.repeat) {
        e.preventDefault();
        setAdminMenuOpen((prev) => !prev);
        return;
      }
      if (e.key === 'Escape' && adminMenuOpen) {
        e.preventDefault();
        setAdminMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [user, profile, adminMenuOpen]);

  useEffect(() => {
    if (!authReady || !user) return;
    let canceled = false;
    setLoadingProfile(true);
    setAccountError(null);

    void (async () => {
      try {
        // Verify whether this session is a managed friend account and whether it is still active
        const managedStatus = await verifyManagedAccountStatus(user);
        if (canceled) return;
        if (managedStatus.isManaged && !managedStatus.active) {
          setAccountError(
            managedStatus.reason || 'This friend account has been paused or removed by its manager.'
          );
          setProfile(null);
          setManagedAccountIds([]);
          await supabase.auth.signOut();
          return;
        }

        const baseProfile = await ensureUserAccount(user);
        if (canceled) return;
        const playerProfile: PlayerProfile = managedStatus.isManaged && managedStatus.record
          ? {
              ...baseProfile,
              isManagedAccount: true,
              managerId: managedStatus.record.managerId,
              loginUsername: managedStatus.record.loginUsername,
            }
          : {
              ...baseProfile,
              isManagedAccount: false,
              managerId: null,
              loginUsername: null,
            };

        setProfile(playerProfile);
        setNeedsSchemaSetup(false);

        if (!playerProfile.isManagedAccount) {
          try {
            const managedRes = await fetchManagedAccounts(user.id);
            if (!canceled) {
              setManagedAccountIds(managedRes.accounts.map((a) => a.id));
            }
          } catch {
            if (!canceled) setManagedAccountIds([]);
          }
        } else {
          setManagedAccountIds([]);
        }

        // Deep-link support (?level=lvl_...) so shared links drop friends right into the room
        const params = new URLSearchParams(window.location.search);
        const sharedId = params.get('level');
        if (sharedId) {
          try {
            const found = await getLevelById(sharedId);
            if (!canceled && found) {
              const isManagersLevel = Boolean(
                playerProfile.isManagedAccount &&
                  playerProfile.managerId &&
                  found.ownerId === playerProfile.managerId
              );
              setActiveLevel(found);
              setStartPlayMode(isManagersLevel);
            }
          } catch {
            // Non-fatal deep link fetch failure
          }
        }
      } catch (err) {
        console.error('Failed to initialize Supabase profile:', err);
        if (canceled) return;
        if (isMissingSchemaError(err)) {
          // Let the user into the lobby immediately so they can copy/run the SQL setup script
          setProfile(buildFallbackProfileFromUser(user));
          setNeedsSchemaSetup(true);
        } else {
          setAccountError(
            formatSupabaseError(err, 'Could not load your account right now. Please try again.')
          );
        }
      } finally {
        if (!canceled) setLoadingProfile(false);
      }
    })();

    return () => {
      canceled = true;
    };
  }, [authReady, user]);

  const handleManagedAccountsChange = useCallback((accounts: ManagedAccountRecord[]) => {
    setManagedAccountIds(accounts.map((a) => a.id));
  }, []);

  const handleOpenLevel = useCallback((level: LevelRecord, playMode: boolean) => {
    setActiveLevel(level);
    setStartPlayMode(playMode);
    setWarpNonce((n) => n + 1);
    const url = new URL(window.location.href);
    url.searchParams.set('level', level.id);
    window.history.replaceState({}, '', url.toString());
  }, []);

  const handleWarpToLevel = useCallback(
    (level: LevelRecord) => {
      setAdminMenuOpen(false);
      handleOpenLevel(level, true);
    },
    [handleOpenLevel]
  );

  const handleEquipLevelDoor = useCallback((level: LevelRecord) => {
    setActiveDoorTarget({ levelId: level.id, levelTitle: level.title });
    equipLevelDoorHandlerRef.current?.(level);
    setAdminMenuOpen(false);
  }, []);

  const handleRegisterEquipLevelDoor = useCallback(
    (handler: ((level: LevelRecord) => void) | null) => {
      equipLevelDoorHandlerRef.current = handler;
    },
    []
  );

  const handleExitLobby = useCallback(() => {
    setActiveLevel(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('level');
    window.history.replaceState({}, '', url.toString());
  }, []);

  const isManagersOwnLevel = Boolean(
    activeLevel &&
      profile?.isManagedAccount &&
      profile.managerId &&
      activeLevel.ownerId === profile.managerId
  );
  const canEditCurrentLevel = Boolean(
    activeLevel &&
      profile &&
      !isManagersOwnLevel &&
      (activeLevel.ownerId === profile.uid ||
        managedAccountIds.includes(activeLevel.ownerId) ||
        (activeLevel.isPublic && activeLevel.allowCollab))
  );

  if (!authReady || (user && loadingProfile && !profile)) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-slate-950 text-slate-200">
        <Loader2 className="w-7 h-7 animate-spin text-emerald-400" />
        <p className="text-sm text-slate-400">Connecting to Graviterra...</p>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {!user || !profile ? (
        <LoginScreen
          perfMode={perfMode}
          onChangePerfMode={handleChangePerfMode}
          accountError={accountError}
        />
      ) : activeLevel ? (
        <GameWorkspace
          key={`${activeLevel.id}-${warpNonce}`}
          initialLevel={activeLevel}
          profile={profile}
          managedAccountIds={managedAccountIds}
          startInPlayMode={startPlayMode}
          perfMode={perfMode}
          squirtGunEnabled={squirtGunEnabled}
          grappleGunEnabled={grappleGunEnabled}
          ignoreTimeLimit={ignoreTimeLimit}
          adminMenuOpen={adminMenuOpen}
          activeDoorTarget={activeDoorTarget}
          onOpenAdminMenu={() => setAdminMenuOpen(true)}
          onWarpToLevel={handleWarpToLevel}
          onRegisterEquipLevelDoor={handleRegisterEquipLevelDoor}
          onExitLobby={handleExitLobby}
        />
      ) : (
        <LobbyScreen
          profile={profile}
          managedAccountIds={managedAccountIds}
          onManagedAccountsChange={handleManagedAccountsChange}
          perfMode={perfMode}
          needsSchemaSetup={needsSchemaSetup}
          onNeedsSchemaSetupChange={setNeedsSchemaSetup}
          onChangePerfMode={handleChangePerfMode}
          onProfileUpdate={setProfile}
          onOpenLevel={handleOpenLevel}
        />
      )}

      {user && profile && (
        <AdminMenuModal
          open={adminMenuOpen}
          profile={profile}
          inLevel={Boolean(activeLevel)}
          canEditCurrentLevel={canEditCurrentLevel}
          currentLevelId={activeLevel?.id ?? null}
          squirtGunEnabled={squirtGunEnabled}
          grappleGunEnabled={grappleGunEnabled}
          ignoreTimeLimit={ignoreTimeLimit}
          activeDoorTarget={activeDoorTarget}
          noGpu={perfMode === 'nogpu'}
          onToggleSquirtGun={handleToggleSquirtGun}
          onToggleGrappleGun={handleToggleGrappleGun}
          onToggleIgnoreTimeLimit={setIgnoreTimeLimit}
          onEquipLevelDoor={handleEquipLevelDoor}
          onWarpToLevel={handleWarpToLevel}
          onClose={() => setAdminMenuOpen(false)}
        />
      )}
    </ErrorBoundary>
  );
}
