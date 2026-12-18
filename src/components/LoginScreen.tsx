import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../lib/firebase';
import { PerfMode } from '../lib/preferences';
import { GraviterraLogo } from './GraviterraLogo';
import { ArrowRight, Cpu, Loader2, MonitorOff } from 'lucide-react';

const TITLE_BACKDROP_SRC = '/src/assets/images/graviterra_title_backdrop_1797518676533.jpg';

interface LoginScreenProps {
  perfMode: PerfMode;
  onChangePerfMode: (mode: PerfMode) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ perfMode, onChangePerfMode }) => {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const isLow = perfMode === 'low';
  const isNoGpu = perfMode === 'nogpu';

  const handleToggleLow = () => {
    onChangePerfMode(isLow ? 'standard' : 'low');
  };

  const handleToggleNoGpu = () => {
    onChangePerfMode(isNoGpu ? 'standard' : 'nogpu');
  };

  const handleGoogleLogin = async () => {
    setSigningIn(true);
    setError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Sign-in was canceled. Click below to try again.');
      } else if (code === 'auth/popup-blocked') {
        setError('Pop-up was blocked by your browser. Please allow pop-ups to sign in.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to sign in right now.');
      }
      setSigningIn(false);
    }
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-slate-950 flex flex-col justify-between">
      {/* Full-Viewport Key Art Backdrop (completely flat solid bg in No GPU Mode) */}
      {!isNoGpu && (
        <div className="absolute inset-0">
          {!imgFailed && !isLow ? (
            <img
              src={TITLE_BACKDROP_SRC}
              alt="Floating grass islands and glowing gravity fields"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover object-center scale-[1.01]"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-sky-950 via-slate-900 to-emerald-950" />
          )}
          <div className="absolute inset-0 bg-gradient-to-r from-slate-950/90 via-slate-950/60 to-slate-950/15" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-slate-950/35" />
        </div>
      )}

      {/* Main Hero Lockup & Login Card over Calm Left Negative Space */}
      <main className="relative z-10 flex-1 flex items-center px-8 sm:px-14 lg:px-20 max-w-2xl">
        <div className="w-full space-y-7">
          <GraviterraLogo size="lg" />

          <div className="space-y-3 max-w-lg">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight [text-wrap:balance]">
              Build seamless worlds and bend gravity together.
            </h1>
            <p className="text-sm sm:text-base text-slate-200/90 leading-relaxed">
              A 2D multiplayer platformer and collaborative level maker with auto-connecting terrain,
              directional gravity fields, and a live pixel shader over smooth 60fps animation.
            </p>
          </div>

          <div className="pt-1 space-y-3 max-w-md">
            <button
              type="button"
              onClick={handleGoogleLogin}
              disabled={signingIn}
              className="w-full flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display font-bold text-base transition-colors disabled:opacity-60 cursor-pointer"
            >
              {signingIn ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Signing in...</span>
                </>
              ) : (
                <>
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#0f172a"
                      d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.74 4.35-5.27 4.35-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.1 14.69 3.2 12.17 3.2 7.21 3.2 3.2 7.21 3.2 12.5s4.01 9.3 8.97 9.3c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.3-.18-1.93z"
                    />
                  </svg>
                  <span>Sign in with Google</span>
                  <ArrowRight className="w-4 h-4 ml-auto" />
                </>
              )}
            </button>

            {error && (
              <p className="text-sm text-rose-300 bg-rose-950/80 border border-rose-500/40 rounded-lg px-3.5 py-2.5">
                {error}
              </p>
            )}

            {/* Mutually Exclusive Performance Mode Toggles (Saved in Cookies) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                role="switch"
                aria-checked={isLow}
                onClick={handleToggleLow}
                className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  isLow
                    ? 'bg-emerald-950 border-emerald-400/70 text-emerald-100'
                    : 'bg-slate-900 border-slate-700/80 text-slate-200 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Cpu className={`w-4 h-4 shrink-0 ${isLow ? 'text-emerald-400' : 'text-slate-400'}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold leading-tight whitespace-nowrap">
                      Low-End PC Mode
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      Half-res 2D · 30fps
                    </div>
                  </div>
                </div>
                <span
                  className={`text-xs font-mono-num font-semibold shrink-0 ${
                    isLow ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {isLow ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={isNoGpu}
                onClick={handleToggleNoGpu}
                className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  isNoGpu
                    ? 'bg-amber-950 border-amber-400/70 text-amber-100'
                    : 'bg-slate-900 border-slate-700/80 text-slate-200 hover:border-slate-500'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MonitorOff className={`w-4 h-4 shrink-0 ${isNoGpu ? 'text-amber-400' : 'text-slate-400'}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold leading-tight whitespace-nowrap">
                      No GPU Mode
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      Pure CPU · Zero canvas
                    </div>
                  </div>
                </div>
                <span
                  className={`text-xs font-mono-num font-semibold shrink-0 ${
                    isNoGpu ? 'text-amber-400' : 'text-slate-400'
                  }`}
                >
                  {isNoGpu ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            <p className="text-xs text-slate-300/80">
              Performance preference is saved in cookies. Your Firebase account saves your levels across devices.
            </p>
          </div>
        </div>
      </main>

      {/* Single Flat Control-Hint Footer Line */}
      <footer className="relative z-10 px-8 sm:px-14 lg:px-20 py-5 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-300/85 border-t border-white/10">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono-num">
          <span>WASD Move</span>
          <span aria-hidden="true">·</span>
          <span>Space Jump</span>
          <span aria-hidden="true">·</span>
          <span>Left Click Paint</span>
          <span aria-hidden="true">·</span>
          <span>Right Click Erase</span>
          <span aria-hidden="true">·</span>
          <span>Tab Toggle Playtest</span>
        </div>
        <div className="text-slate-400">One-Server Multiplayer · Seamless Auto-Tiling</div>
      </footer>
    </div>
  );
};
