export type PerfMode = 'standard' | 'low' | 'nogpu';

const PERF_MODE_COOKIE = 'graviterra_perf_mode';
const LEGACY_LOW_SPEC_COOKIE = 'graviterra_low_spec';

export function readPerfModeCookie(): PerfMode {
  if (typeof document === 'undefined') return 'standard';
  const parts = document.cookie.split(';');
  let legacyLow = false;

  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${PERF_MODE_COOKIE}=`)) {
      const val = trimmed.slice(PERF_MODE_COOKIE.length + 1);
      if (val === 'low' || val === 'nogpu' || val === 'standard') {
        return val;
      }
    } else if (trimmed.startsWith(`${LEGACY_LOW_SPEC_COOKIE}=`)) {
      legacyLow = trimmed.slice(LEGACY_LOW_SPEC_COOKIE.length + 1) === '1';
    }
  }

  return legacyLow ? 'low' : 'standard';
}

export function writePerfModeCookie(mode: PerfMode): void {
  if (typeof document === 'undefined') return;
  const maxAge = 60 * 60 * 24 * 365; // 1 year
  document.cookie = `${PERF_MODE_COOKIE}=${mode}; path=/; max-age=${maxAge}; SameSite=Lax`;
  // Keep legacy cookie cleared/synced so old sessions stay consistent
  document.cookie = `${LEGACY_LOW_SPEC_COOKIE}=${mode === 'low' ? '1' : '0'}; path=/; max-age=${maxAge}; SameSite=Lax`;
}
