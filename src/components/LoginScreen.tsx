import React, { useState } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { sanitizeUsername } from '../lib/levelService';
import { isManagedSyntheticEmail, resolveSignInIdentifier } from '../lib/managedAccounts';
import { PerfMode } from '../lib/preferences';
import { GraviterraLogo } from './GraviterraLogo';
import { ArrowRight, Cpu, Loader2, MonitorOff } from 'lucide-react';

const TITLE_BACKDROP_SRC = '/src/assets/images/graviterra_title_backdrop_1797518676533.jpg';

interface LoginScreenProps {
  perfMode: PerfMode;
  onChangePerfMode: (mode: PerfMode) => void;
  accountError?: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  perfMode,
  onChangePerfMode,
  accountError,
}) => {
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const isLow = perfMode === 'low';
  const isNoGpu = perfMode === 'nogpu';

  const handleToggleLow = () => {
    onChangePerfMode(isLow ? 'standard' : 'low');
  };

  const handleToggleNoGpu = () => {
    onChangePerfMode(isNoGpu ? 'standard' : 'nogpu');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setError(
        'Supabase environment variables (VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY) are missing.'
      );
      return;
    }

    const cleanIdentifier = identifier.trim();
    if (!cleanIdentifier || !password) return;

    setSubmitting(true);
    setError(null);
    setInfoMessage(null);

    try {
      if (authMode === 'signup') {
        if (!cleanIdentifier.includes('@')) {
          throw new Error(
            'Enter a valid email address to create a new account. Friend username accounts can be created inside a signed-in account.'
          );
        }
        if (isManagedSyntheticEmail(cleanIdentifier)) {
          throw new Error('That email domain is reserved for managed friend accounts.');
        }
        const cleanHandle = sanitizeUsername(username || cleanIdentifier.split('@')[0]);
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanIdentifier,
          password,
          options: {
            data: {
              username: cleanHandle,
            },
          },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setInfoMessage(
            'Account created! Check your email to confirm your account, or turn off "Confirm email" in Supabase Authentication -> Providers -> Email for instant sign-in.'
          );
          setAuthMode('signin');
        }
      } else {
        const resolved = resolveSignInIdentifier(cleanIdentifier);
        if (!resolved.ok) {
          throw new Error(resolved.error);
        }
        if (!resolved.isUsernameLogin && isManagedSyntheticEmail(resolved.email)) {
          throw new Error('Sign in with your friend login username (without the domain).');
        }
        const { error: signInError } = await supabase.auth.signInWithPassword({
          email: resolved.email,
          password,
        });
        if (signInError) {
          if (
            resolved.isUsernameLogin &&
            signInError.message.toLowerCase().includes('invalid login credentials')
          ) {
            throw new Error(
              'Invalid username or password. Email accounts must sign in using their email address.'
            );
          }
          throw signInError;
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to sign in right now.';
      if (msg.toLowerCase().includes('email not confirmed')) {
        setError(
          'Your email is not confirmed yet. Click the confirmation link in your inbox, or turn off "Confirm email" in Supabase -> Authentication -> Providers -> Email.'
        );
      } else {
        setError(msg);
      }
    } finally {
      setSubmitting(false);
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
          <div className="absolute inset-0 bg-gradient-to-r from-slate-950/92 via-slate-950/70 to-slate-950/20" />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/85 via-transparent to-slate-950/35" />
        </div>
      )}

      {/* Main Hero Lockup & Auth Form over Calm Left Negative Space */}
      <main className="relative z-10 flex-1 flex items-center px-8 sm:px-14 lg:px-20 max-w-2xl overflow-y-auto py-6">
        <div className="w-full space-y-6">
          <GraviterraLogo size="lg" />

          <div className="space-y-2.5 max-w-lg">
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-white leading-tight [text-wrap:balance]">
              Build seamless worlds and bend gravity together.
            </h1>
            <p className="text-sm text-slate-200/90 leading-relaxed">
              A 2D multiplayer platformer and collaborative level maker with auto-connecting terrain,
              directional gravity fields, and instant real-time syncing.
            </p>
          </div>

          <div className="pt-1 space-y-3 max-w-md">
            {/* Sign In / Create Account Switcher */}
            <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-900/90 border border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signin');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  authMode === 'signin'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode('signup');
                  setError(null);
                  setInfoMessage(null);
                }}
                className={`py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  authMode === 'signup'
                    ? 'bg-emerald-400 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Create Account
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-2.5">
              {authMode === 'signup' && (
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Player name (e.g. Explorer)"
                  maxLength={24}
                  autoComplete="nickname"
                  className="w-full px-4 py-2.5 rounded-xl bg-slate-900/95 border border-slate-700/80 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400"
                />
              )}
              <input
                type={authMode === 'signup' ? 'email' : 'text'}
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={
                  authMode === 'signup' ? 'Email address' : 'Email address / Username'
                }
                autoComplete={authMode === 'signup' ? 'email' : 'username'}
                spellCheck={false}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-900/95 border border-slate-700/80 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400"
              />
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={authMode === 'signup' ? 'Password (min 6 characters)' : 'Password'}
                autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                className="w-full px-4 py-2.5 rounded-xl bg-slate-900/95 border border-slate-700/80 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-emerald-400"
              />

              <button
                type="submit"
                disabled={submitting}
                className="w-full flex items-center justify-center gap-3 px-6 py-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 text-slate-950 font-display font-bold text-base transition-colors disabled:opacity-60 cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>{authMode === 'signup' ? 'Creating account...' : 'Signing in...'}</span>
                  </>
                ) : (
                  <>
                    <span>{authMode === 'signup' ? 'Create Account & Play' : 'Sign In'}</span>
                    <ArrowRight className="w-4 h-4 ml-auto" />
                  </>
                )}
              </button>
            </form>

            {infoMessage && (
              <p className="text-xs text-emerald-200 bg-emerald-950/85 border border-emerald-500/40 rounded-lg px-3.5 py-2.5 leading-relaxed">
                {infoMessage}
              </p>
            )}

            {(error || accountError) && (
              <p className="text-xs text-rose-300 bg-rose-950/85 border border-rose-500/40 rounded-lg px-3.5 py-2.5 break-words leading-relaxed">
                {error || accountError}
              </p>
            )}

            {/* Mutually Exclusive Performance Mode Toggles (Saved in Cookies) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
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
              Powered by Supabase Postgres &amp; Realtime. Have old levels on Firebase? Sign in and click
              &ldquo;Import from Firebase&rdquo; in the lobby.
            </p>
          </div>
        </div>
      </main>

      {/* Single Flat Control-Hint Footer Line */}
      <footer className="relative z-10 px-8 sm:px-14 lg:px-20 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-300/85 border-t border-white/10">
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
        <div className="text-slate-400">Supabase Realtime Multiplayer · Seamless Auto-Tiling</div>
      </footer>
    </div>
  );
};
