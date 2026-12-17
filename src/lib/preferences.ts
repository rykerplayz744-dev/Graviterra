const LOW_SPEC_COOKIE = 'graviterra_low_spec';

export function readLowSpecCookie(): boolean {
  if (typeof document === 'undefined') return false;
  const parts = document.cookie.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(`${LOW_SPEC_COOKIE}=`)) {
      return trimmed.slice(LOW_SPEC_COOKIE.length + 1) === '1';
    }
  }
  return false;
}

export function writeLowSpecCookie(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  const maxAge = 60 * 60 * 24 * 365; // 1 year
  document.cookie = `${LOW_SPEC_COOKIE}=${enabled ? '1' : '0'}; path=/; max-age=${maxAge}; SameSite=Lax`;
}
