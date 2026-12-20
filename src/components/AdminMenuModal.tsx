import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LevelDoorTarget, LevelRecord, LevelTheme, PlayerProfile } from '../types/game';
import { fetchAllLevelsForAdmin, isLocalOnlyLevelId } from '../lib/levelService';
import { TileSwatch } from './TileSwatch';
import {
  Anchor,
  DoorOpen,
  Droplets,
  Hammer,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  TimerOff,
  X,
} from 'lucide-react';

interface AdminMenuModalProps {
  open: boolean;
  profile: PlayerProfile;
  inLevel: boolean;
  canEditCurrentLevel: boolean;
  currentLevelId?: string | null;
  squirtGunEnabled: boolean;
  grappleGunEnabled: boolean;
  ignoreTimeLimit: boolean;
  activeDoorTarget: LevelDoorTarget | null;
  noGpu?: boolean;
  onToggleSquirtGun: (enabled: boolean) => void;
  onToggleGrappleGun: (enabled: boolean) => void;
  onToggleIgnoreTimeLimit: (enabled: boolean) => void;
  onEquipLevelDoor: (level: LevelRecord) => void;
  onWarpToLevel: (level: LevelRecord) => void;
  onClose: () => void;
}

const THEME_LABELS: Record<LevelTheme, string> = {
  meadow: 'Meadow',
  sunset: 'Sunset',
  twilight: 'Twilight',
  alpine: 'Alpine',
};

export const AdminMenuModal: React.FC<AdminMenuModalProps> = ({
  open,
  profile,
  inLevel,
  canEditCurrentLevel,
  currentLevelId,
  squirtGunEnabled,
  grappleGunEnabled,
  ignoreTimeLimit,
  activeDoorTarget,
  noGpu = false,
  onToggleSquirtGun,
  onToggleGrappleGun,
  onToggleIgnoreTimeLimit,
  onEquipLevelDoor,
  onWarpToLevel,
  onClose,
}) => {
  const [levels, setLevels] = useState<LevelRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');

  const loadLevels = useCallback(async () => {
    setLoading(true);
    try {
      const all = await fetchAllLevelsForAdmin(profile.uid);
      setLevels(all);
    } finally {
      setLoading(false);
    }
  }, [profile.uid]);

  useEffect(() => {
    if (!open) return;
    void loadLevels();
  }, [open, loadLevels]);

  const filteredLevels = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return levels;
    return levels.filter(
      (l) =>
        l.title.toLowerCase().includes(q) ||
        l.ownerName.toLowerCase().includes(q) ||
        l.theme.toLowerCase().includes(q) ||
        l.id.toLowerCase().includes(q)
    );
  }, [levels, query]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl max-h-[86vh] rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3 bg-slate-950/60">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-violet-500/20 border border-violet-400/40 flex items-center justify-center text-violet-300">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h2 className="font-display text-base font-bold text-white leading-tight">
                Admin Menu
              </h2>
              <p className="text-[11px] text-slate-400 font-mono-num">
                Press Right Ctrl to toggle
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Admin Menu"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="p-5 space-y-5 overflow-y-auto">
          {/* Admin Gadgets Section: Squirt Gun */}
          <section className="space-y-2.5">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Admin Gadgets
            </div>
            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    squirtGunEnabled
                      ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  <Droplets className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Squirt Gun</div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Equips a squirt gun in Play Mode. Left-click to squirt water drops with light
                    knockback, or right-click to blast a straight hydro beam that sends players
                    flying.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={squirtGunEnabled}
                onClick={() => onToggleSquirtGun(!squirtGunEnabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  squirtGunEnabled
                    ? 'bg-cyan-400 border-cyan-300'
                    : 'bg-slate-800 border-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-slate-950 shadow transition-transform ${
                    squirtGunEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    grappleGunEnabled
                      ? 'bg-orange-500/20 border-orange-400/50 text-orange-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  <Anchor className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Grapple Gun</div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Equips a grapple gun in Play Mode. Left-click to shoot a physics rope onto
                    terrain, swing with A/D, reel with W/S or scroll, and press Space or right-click
                    to release. Cannot be equipped with the Squirt Gun.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={grappleGunEnabled}
                onClick={() => onToggleGrappleGun(!grappleGunEnabled)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  grappleGunEnabled
                    ? 'bg-orange-400 border-orange-300'
                    : 'bg-slate-800 border-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-slate-950 shadow transition-transform ${
                    grappleGunEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 rounded-xl bg-slate-950/80 border border-slate-800">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                    ignoreTimeLimit
                      ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                      : 'bg-slate-900 border-slate-800 text-slate-400'
                  }`}
                >
                  <TimerOff className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white">Ignore Time Limit</div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Disables the level countdown for you so you never time out while hanging out or
                    squirting friends.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={ignoreTimeLimit}
                onClick={() => onToggleIgnoreTimeLimit(!ignoreTimeLimit)}
                className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                  ignoreTimeLimit
                    ? 'bg-amber-400 border-amber-300'
                    : 'bg-slate-800 border-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-5 w-5 rounded-full bg-slate-950 shadow transition-transform ${
                    ignoreTimeLimit ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </section>

          {/* Secret Editor Block: Level Door */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TileSwatch code="ld" size={22} noGpu={noGpu} />
                <span className="text-[11px] font-bold uppercase tracking-wider text-violet-300">
                  Level Door — Secret Editor Block
                </span>
                <span className="text-[11px] font-mono-num text-slate-500">
                  ({filteredLevels.length})
                </span>
              </div>

              <button
                type="button"
                onClick={() => void loadLevels()}
                disabled={loading}
                title="Refresh level list"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-semibold text-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            <p className="text-xs text-slate-400">
              {inLevel && canEditCurrentLevel
                ? 'Choose any level below to equip the secret Level Door block in your level editor. Players who walk into the placed door are brought straight to that level.'
                : 'Choose any level below to open it, or enter an editable level to paint secret Level Door blocks in the level editor.'}
            </p>

            {activeDoorTarget && inLevel && canEditCurrentLevel && (
              <div className="px-3 py-2 rounded-lg bg-violet-950/60 border border-violet-400/40 text-xs text-violet-200 flex items-center justify-between gap-2">
                <span className="truncate">
                  Active door destination:{' '}
                  <strong className="text-white">{activeDoorTarget.levelTitle}</strong>
                </span>
              </div>
            )}

            {/* Search bar */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search any level by name, creator, or theme..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-950 border border-slate-800 focus:border-violet-400 focus:outline-none text-xs text-white placeholder:text-slate-500"
              />
            </div>

            {/* Level list */}
            <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 divide-y divide-slate-800/80">
              {loading && levels.length === 0 ? (
                <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                  <span>Loading all levels...</span>
                </div>
              ) : filteredLevels.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  No matching levels found.
                </div>
              ) : (
                filteredLevels.map((lvl) => {
                  const isCurrent = currentLevelId === lvl.id;
                  const isLocal = isLocalOnlyLevelId(lvl.id);
                  const isSelectedTarget = activeDoorTarget?.levelId === lvl.id;
                  return (
                    <div
                      key={lvl.id}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-3 transition-colors ${
                        isSelectedTarget ? 'bg-violet-950/40' : 'hover:bg-slate-900/70'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-white truncate">
                            {lvl.title}
                          </span>
                          {isCurrent && (
                            <span className="text-[10px] font-mono-num uppercase tracking-wide text-emerald-300 shrink-0">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 font-mono-num flex items-center gap-1.5 truncate">
                          <span>By {lvl.ownerName}</span>
                          <span aria-hidden="true">·</span>
                          <span>{THEME_LABELS[lvl.theme]}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {isLocal ? 'Local' : lvl.isPublic ? 'Public' : 'Private'}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {inLevel && canEditCurrentLevel && (
                          <button
                            type="button"
                            onClick={() => onEquipLevelDoor(lvl)}
                            title="Equip the secret Level Door block in the editor linked to this level"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-violet-500 hover:bg-violet-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <Hammer className="w-3.5 h-3.5" />
                            <span>Use Door Block</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onWarpToLevel(lvl)}
                          title="Enter this level immediately"
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer"
                        >
                          <DoorOpen className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Go</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
