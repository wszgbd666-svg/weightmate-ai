/**
 * Timezone helpers for Edge Functions (Deno).
 *
 * Kept as a local copy of packages/shared/src/time.ts because Edge Functions are
 * deployed as a standalone bundle and cannot import from the monorepo.
 */

export function timezoneOffsetMinutes(timeZone: string, at: Date): number {
  try {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const parts = formatter.formatToParts(at);
    const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
    const hour = get('hour') === 24 ? 0 : get('hour');
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), hour, get('minute'), get('second'));
    return (asUtc - at.getTime()) / 60_000;
  } catch {
    return 0; // unknown zone → behave as UTC rather than throwing
  }
}

/**
 * Start of the user's local day, clamped so the window can never exceed 24h.
 *
 * The clamp is the anti-abuse rule: hopping timezones must not hand out a fresh
 * quota several times a day.
 */
export function quotaWindowStart(timeZone: string, at: Date = new Date()): Date {
  const offset = timezoneOffsetMinutes(timeZone, at);
  const shifted = new Date(at.getTime() + offset * 60_000);
  shifted.setUTCHours(0, 0, 0, 0);
  const localStart = new Date(shifted.getTime() - offset * 60_000);
  const floor = new Date(at.getTime() - 24 * 60 * 60 * 1000);
  return localStart.getTime() < floor.getTime() ? floor : localStart;
}
