/**
 * Pure helpers for the App -> WeightMate AI agent bridge.
 *
 * The agent is an optional companion: with no EXPO_PUBLIC_AGENT_URL configured
 * nothing here is called and the app behaves exactly as before. Kept free of
 * Expo/React Native imports so the logic can be unit-tested with plain tsx.
 */

export interface StepSyncMark {
  steps: number;
  /** timestamp of the last successful scheduling (ms) */
  at: number;
}

export interface StepsPayload {
  steps: number;
  day?: string;
}

export const STEP_SYNC_MIN_INTERVAL_MS = 60_000;
export const STEPS_MAX = 200_000;

/** Accept only absolute http(s) URLs; strip trailing slashes (".../agent/" -> ".../agent"). */
export function normalizeAgentBaseUrl(raw: string | undefined | null): string | null {
  const value = (raw ?? '').trim().replace(/\/+$/, '');
  if (!value || !/^https?:\/\//i.test(value)) return null;
  return value;
}

/** Mirror of the server-side Pydantic bound (0..200000) so bad values never leave the device. */
export function buildStepsPayload(steps: number, day?: string): StepsPayload | null {
  if (typeof steps !== 'number' || !Number.isFinite(steps)) return null;
  const rounded = Math.round(steps);
  if (rounded < 0 || rounded > STEPS_MAX) return null;
  return day ? { steps: rounded, day } : { steps: rounded };
}

/**
 * The native step counter polls every 2 s. Upload the first ready value, then
 * only when the count changed and at least a minute has passed since the last
 * upload — roughly 1 request per minute instead of 30.
 */
export function shouldSyncSteps(prev: StepSyncMark | null, steps: number, now: number): boolean {
  if (typeof steps !== 'number' || !Number.isFinite(steps) || steps <= 0) return false;
  if (!prev) return true;
  if (prev.steps === steps) return false;
  return now - prev.at >= STEP_SYNC_MIN_INTERVAL_MS;
}

export interface AgentToken {
  token: string;
  expiresIn: number;
}

export async function fetchAgentToken(
  baseUrl: string,
  username: string,
  fetchImpl: typeof fetch = fetch,
  password?: string,
): Promise<AgentToken | null> {
  try {
    const resp = await fetchImpl(`${baseUrl}/api/auth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(password ? { username, password } : { username }),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { token?: unknown; expires_in?: unknown };
    if (typeof data.token !== 'string' || !data.token) return null;
    const expiresIn = Number(data.expires_in);
    return { token: data.token, expiresIn: Number.isFinite(expiresIn) ? expiresIn : 0 };
  } catch {
    return null;
  }
}

export async function pushSteps(
  baseUrl: string,
  token: string,
  payload: StepsPayload,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  try {
    const resp = await fetchImpl(`${baseUrl}/api/steps`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    return resp.ok;
  } catch {
    return false;
  }
}
