import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { formatSupabaseError, isMissingSchemaError, supabase } from './lib/supabase';
import {
  buildFallbackProfileFromUser,
  ensureUserAccount,
  getLevelById,
} from './lib/levelService';
import { PerfMode, readPerfModeCookie, writePerfModeCookie } from './lib/preferences';
import { LevelRecord, PlayerProfile } from './types/game';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginScreen } from './components/LoginScreen';
import { LobbyScreen } from './components/LobbyScreen';
import { GameWorkspace } from './components/GameWorkspace';
import { Loader2 } from 'lucide-react';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<PlayerProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [needsSchemaSetup, setNeedsSchemaSetup] = useState(false);
  const [accountError, setAccountError] = useState<string | null>(null);
  const [perfMode, setPerfMode] = useState<PerfMode>(() => readPerfModeCookie());

  const [activeLevel, setActiveLevel] = useState<LevelRecord | null>(null);
  const [startPlayMode, setStartPlayMode] = useState<boolean>(false);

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
        setActiveLevel(null);
        setNeedsSchemaSetup(false);
        setAccountError(null);
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    let canceled = false;
    setLoadingProfile(true);
    setAccountError(null);

    void (async () => {
      try {
        const playerProfile = await ensureUserAccount(user);
        if (canceled) return;
        setProfile(playerProfile);
        setNeedsSchemaSetup(false);

        // Deep-link support (?level=lvl_...) so shared links drop friends right into the room
        const params = new URLSearchParams(window.location.search);
        const sharedId = params.get('level');
        if (sharedId) {
          try {
            const found = await getLevelById(sharedId);
            if (!canceled && found) {
              setActiveLevel(found);
              setStartPlayMode(false);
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

  const handleOpenLevel = (level: LevelRecord, playMode: boolean) => {
    setActiveLevel(level);
    setStartPlayMode(playMode);
    const url = new URL(window.location.href);
    url.searchParams.set('level', level.id);
    window.history.replaceState({}, '', url.toString());
  };

  const handleExitLobby = () => {
    setActiveLevel(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('level');
    window.history.replaceState({}, '', url.toString());
  };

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
          key={activeLevel.id}
          initialLevel={activeLevel}
          profile={profile}
          startInPlayMode={startPlayMode}
          perfMode={perfMode}
          onExitLobby={handleExitLobby}
        />
      ) : (
        <LobbyScreen
          profile={profile}
          perfMode={perfMode}
          needsSchemaSetup={needsSchemaSetup}
          onNeedsSchemaSetupChange={setNeedsSchemaSetup}
          onChangePerfMode={handleChangePerfMode}
          onProfileUpdate={setProfile}
          onOpenLevel={handleOpenLevel}
        />
      )}
    </ErrorBoundary>
  );
}
