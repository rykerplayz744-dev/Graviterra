import { useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { auth } from './lib/firebase';
import { ensureUserAccount, getLevelById } from './lib/levelService';
import { readLowSpecCookie, writeLowSpecCookie } from './lib/preferences';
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
  const [lowSpec, setLowSpec] = useState<boolean>(() => readLowSpecCookie());

  const [activeLevel, setActiveLevel] = useState<LevelRecord | null>(null);
  const [startPlayMode, setStartPlayMode] = useState<boolean>(false);

  const handleToggleLowSpec = () => {
    setLowSpec((prev) => {
      const next = !prev;
      writeLowSpecCookie(next);
      return next;
    });
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setActiveLevel(null);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;
    let canceled = false;
    setLoadingProfile(true);

    void (async () => {
      try {
        const playerProfile = await ensureUserAccount(user);
        if (canceled) return;
        setProfile(playerProfile);

        // Deep-link support (?level=lvl_...) so shared links drop friends right into the room
        const params = new URLSearchParams(window.location.search);
        const sharedId = params.get('level');
        if (sharedId) {
          const found = await getLevelById(sharedId);
          if (!canceled && found) {
            setActiveLevel(found);
            setStartPlayMode(false);
          }
        }
      } catch (err) {
        console.error('Failed to initialize account:', err);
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
        <LoginScreen lowSpec={lowSpec} onToggleLowSpec={handleToggleLowSpec} />
      ) : activeLevel ? (
        <GameWorkspace
          key={activeLevel.id}
          initialLevel={activeLevel}
          profile={profile}
          startInPlayMode={startPlayMode}
          lowSpec={lowSpec}
          onExitLobby={handleExitLobby}
        />
      ) : (
        <LobbyScreen
          profile={profile}
          lowSpec={lowSpec}
          onToggleLowSpec={handleToggleLowSpec}
          onProfileUpdate={setProfile}
          onOpenLevel={handleOpenLevel}
        />
      )}
    </ErrorBoundary>
  );
}
