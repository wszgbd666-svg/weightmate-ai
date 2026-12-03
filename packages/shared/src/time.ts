/**
 * Time parsing that never guesses.
 *
 * Rules:
 *  - "9:00" and "09:00" are both accepted (users type both).
 *  - A sleep window crossing midnight is detected from parsed minutes, never
 *    from string comparison ('9:00' > '07:00' is true as text but wrong as time).
 *  - Durations outside (0, 16h] are rejected instead of silently stored.
 */

const TIME_RE = /^(\d{1,2}):(\d{2})$/;

/** Minutes since local midnight, or null when the input is not a valid time. */
export function parseTimeToMinutes(value: string): number | null {
  const match = TIME_RE.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

export function minutesToTime(minutes: number): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${`${Math.floor(m / 60)}`.padStart(2, '0')}:${`${m % 60}`.padStart(2, '0')}`;
}

export interface SleepWindow {
  minutes: number;
  /** True when bedtime is later than wake time, i.e. the sleep spans midnight. */
  crossMidnight: boolean;
  bedMinutes: number;
  wakeMinutes: number;
}

/** Max plausible single sleep session. Anything longer is a data-entry error. */
export const MAX_SLEEP_MINUTES = 16 * 60;

export function sleepWindow(bedtime: string, wake: string): SleepWindow | null {
  const bed = parseTimeToMinutes(bedtime);
  const wak = parseTimeToMinutes(wake);
  if (bed === null || wak === null) return null;

  const crossMidnight = bed > wak;
  const minutes = crossMidnight ? 1440 - bed + wak : wak - bed;
  if (minutes <= 0 || minutes > MAX_SLEEP_MINUTES) return null;
  return { minutes, crossMidnight, bedMinutes: bed, wakeMinutes: wak };
}

/**
 * UTC instant of "today 00:00" in an IANA timezone.
 *
 * Uses Intl rather than a tz database dependency. Around a DST transition the
 * offset can be off by up to an hour for the boundary day; that is acceptable
 * for a daily quota window and is documented in the audit report.
 */
export function timezoneOffsetMinutes(timeZone: string, at: Date): number {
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
}

/** Local calendar date (YYYY-MM-DD) in the given timezone. */
export function localDateISO(timeZone: string, at: Date = new Date()): string {
  const offset = timezoneOffsetMinutes(timeZone, at);
  const shifted = new Date(at.getTime() + offset * 60_000);
  const y = shifted.getUTCFullYear();
  const m = `${shifted.getUTCMonth() + 1}`.padStart(2, '0');
  const d = `${shifted.getUTCDate()}`.padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** UTC instant when the current local day started, for daily quota windows. */
export function startOfLocalDayUtc(timeZone: string, at: Date = new Date()): Date {
  const offset = timezoneOffsetMinutes(timeZone, at);
  const shifted = new Date(at.getTime() + offset * 60_000);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() - offset * 60_000);
}

/** Device timezone, falling back to UTC when Intl is unavailable. */
export function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}
