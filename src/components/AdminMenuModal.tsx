import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { LevelRecord, LevelTheme, PlayerProfile } from '../types/game';
import { fetchAllLevelsForAdmin, isLocalOnlyLevelId } from '../lib/levelService';
import {
  DoorOpen,
  Droplets,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';

interface AdminMenuModalProps {
  open: boolean;
  profile: PlayerProfile;
  inLevel: boolean;
  currentLevelId?: string | null;
  squirtGunEnabled: boolean;
  placedDoorCount: number;
  onToggleSquirtGun: (enabled: boolean) => void;
  onWarpToLevel: (level: LevelRecord) => void;
  onSpawnLevelDoor?: (level: LevelRecord) => void;
  onClearLevelDoors?: () => void;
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
  currentLevelId,
  squirtGunEnabled,
  placedDoorCount,
  onToggleSquirtGun,
  onWarpToLevel,
  onSpawnLevelDoor,
  onClearLevelDoors,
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
                    Equips a squirt gun in Play Mode. Click anywhere on screen (outside the level
                    editor) to squirt water drops in that direction.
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
          </section>

          {/* Level Door Section */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <DoorOpen className="w-4 h-4 text-violet-300" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Level Door
                </span>
                <span className="text-[11px] font-mono-num text-slate-500">
                  ({filteredLevels.length} {filteredLevels.length === 1 ? 'level' : 'levels'})
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {inLevel && placedDoorCount > 0 && onClearLevelDoors && (
                  <button
                    type="button"
                    onClick={onClearLevelDoors}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-950/70 hover:bg-rose-900/70 border border-rose-500/40 text-[11px] font-semibold text-rose-200 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Clear Doors ({placedDoorCount})</span>
                  </button>
                )}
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
            </div>

            <p className="text-xs text-slate-400">
              Choose any level in the game to warp straight into it
              {inLevel ? ', or place a glowing Level Door right in front of you.' : '.'}
            </p>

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
                  return (
                    <div
                      key={lvl.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-900/70 transition-colors"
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
                        {inLevel && onSpawnLevelDoor && (
                          <button
                            type="button"
                            onClick={() => onSpawnLevelDoor(lvl)}
                            title="Spawn a glowing Level Door in front of your character"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 border border-violet-400/40 text-violet-200 text-xs font-semibold transition-colors cursor-pointer"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>Place Door</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onWarpToLevel(lvl)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
                        >
                          <DoorOpen className="w-3.5 h-3.5" />
                          <span>Enter</span>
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
