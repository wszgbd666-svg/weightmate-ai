/**
 * Optional bridge to the WeightMate AI agent (steps upload).
 *
 * Configure with EXPO_PUBLIC_AGENT_URL=https://app.zhinengzhuli.xyz/agent and
 * EXPO_PUBLIC_AGENT_USERNAME=demo. Without the URL every call is a no-op, so
 * local-only mode never touches the network. All failures are swallowed: the
 * step card must work offline.
 */
import Constants from 'expo-constants';
import {
  buildStepsPayload,
  fetchAgentToken,
  normalizeAgentBaseUrl,
  pushSteps,
  type AgentToken,
} from './agentSync';

export interface AgentConfig {
  baseUrl: string;
  username: string;
}

let cached: { key: string; token: string; expiresAt: number } | null = null;

export function getAgentConfig(): AgentConfig | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { agentUrl?: string; agentUsername?: string };
  const baseUrl = normalizeAgentBaseUrl(process.env.EXPO_PUBLIC_AGENT_URL || extra.agentUrl);
  if (!baseUrl) return null;
  const rawName = process.env.EXPO_PUBLIC_AGENT_USERNAME || extra.agentUsername || 'demo';
  const username = rawName.trim().toLowerCase() || 'demo';
  return { baseUrl, username };
}

async function resolveToken(config: AgentConfig): Promise<string | null> {
  const key = `${config.baseUrl}|${config.username}`;
  const now = Date.now();
  if (cached && cached.key === key && cached.expiresAt > now) return cached.token;
  const issued: AgentToken | null = await fetchAgentToken(config.baseUrl, config.username);
  if (!issued) return null;
  const ttlMs = issued.expiresIn > 0 ? issued.expiresIn * 1000 : 7 * 24 * 3600 * 1000;
  cached = { key, token: issued.token, expiresAt: now + Math.max(60_000, ttlMs - 60_000) };
  return issued.token;
}

/** Best-effort upload of today's step count so the agent can answer "我今天走了多少步". */
export async function syncTodaySteps(steps: number, day?: string): Promise<boolean> {
  const config = getAgentConfig();
  if (!config) return false;
  const payload = buildStepsPayload(steps, day);
  if (!payload) return false;
  const token = await resolveToken(config);
  if (!token) return false;
  return pushSteps(config.baseUrl, token, payload);
}
