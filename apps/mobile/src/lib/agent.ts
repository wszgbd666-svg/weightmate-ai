/**
 * Optional bridge to the WeightMate AI agent: account login + steps upload.
 *
 * Base URL comes from EXPO_PUBLIC_AGENT_URL. When the user signs in from
 * Profile with the same username/password as the web app, today's steps sync
 * to that account. Without a stored account it falls back to
 * EXPO_PUBLIC_AGENT_USERNAME / "demo" so the step card keeps working offline.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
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
  password?: string;
}

export interface AgentAccount {
  username: string;
  password: string;
  displayName?: string;
}

export interface AgentLoginResult {
  ok: boolean;
  username?: string;
  displayName?: string;
  error?: string;
}

export const AGENT_ACCOUNT_KEY = 'wm.agent.account.v1';

let cached: { key: string; token: string; expiresAt: number } | null = null;

function resolveBaseUrl(): string | null {
  const extra = (Constants.expoConfig?.extra ?? {}) as { agentUrl?: string };
  return normalizeAgentBaseUrl(process.env.EXPO_PUBLIC_AGENT_URL || extra.agentUrl);
}

export function getAgentConfig(): AgentConfig | null {
  const baseUrl = resolveBaseUrl();
  if (!baseUrl) return null;
  const rawName = process.env.EXPO_PUBLIC_AGENT_USERNAME || 'demo';
  const username = rawName.trim().toLowerCase() || 'demo';
  return { baseUrl, username };
}

export async function loadAgentAccount(): Promise<AgentAccount | null> {
  try {
    const raw = await AsyncStorage.getItem(AGENT_ACCOUNT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<AgentAccount>;
    if (!data || typeof data.username !== 'string' || typeof data.password !== 'string') return null;
    return { username: data.username, password: data.password, displayName: data.displayName };
  } catch {
    return null;
  }
}

async function getEffectiveConfig(): Promise<AgentConfig | null> {
  const baseUrl = resolveBaseUrl();
  if (!baseUrl) return null;
  const account = await loadAgentAccount();
  if (account && account.username) {
    return { baseUrl, username: account.username.trim().toLowerCase(), password: account.password };
  }
  return getAgentConfig();
}

/** Sign in with a web account; stores credentials locally and primes the token cache. */
export async function loginAgentAccount(rawUsername: string, password: string): Promise<AgentLoginResult> {
  const baseUrl = resolveBaseUrl();
  if (!baseUrl) return { ok: false, error: '未配置智能体服务地址' };
  const username = rawUsername.trim().toLowerCase();
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(username) && username.length <= 64;
  const isLegacyName = /^[a-z0-9_]{3,20}$/.test(username);
  if (!isEmail && !isLegacyName) {
    return { ok: false, error: '请输入有效邮箱，例如 name@example.com' };
  }
  if (!password) return { ok: false, error: '请输入密码' };
  try {
    const resp = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = (await resp.json().catch(() => ({}))) as {
      token?: unknown;
      expires_in?: unknown;
      display_name?: unknown;
      detail?: unknown;
    };
    if (!resp.ok) {
      return { ok: false, error: typeof data.detail === 'string' ? data.detail : `登录失败（${resp.status}）` };
    }
    if (typeof data.token !== 'string' || !data.token) return { ok: false, error: '服务未返回登录凭据' };
    const displayName = typeof data.display_name === 'string' && data.display_name ? data.display_name : username;
    const account: AgentAccount = { username, password, displayName };
    await AsyncStorage.setItem(AGENT_ACCOUNT_KEY, JSON.stringify(account));
    const ttlSeconds = Number(data.expires_in);
    const ttlMs = Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? ttlSeconds * 1000 : 7 * 24 * 3600 * 1000;
    cached = { key: `${baseUrl}|${username}`, token: data.token, expiresAt: Date.now() + Math.max(60_000, ttlMs - 60_000) };
    return { ok: true, username, displayName };
  } catch {
    return { ok: false, error: '网络不可用，请稍后重试' };
  }
}

export async function logoutAgentAccount(): Promise<void> {
  try {
    await AsyncStorage.removeItem(AGENT_ACCOUNT_KEY);
  } catch {
    /* ignore */
  }
  cached = null;
}

async function resolveToken(config: AgentConfig): Promise<string | null> {
  const key = `${config.baseUrl}|${config.username}`;
  const now = Date.now();
  if (cached && cached.key === key && cached.expiresAt > now) return cached.token;
  const issued: AgentToken | null = await fetchAgentToken(config.baseUrl, config.username, fetch, config.password);
  if (!issued) return null;
  const ttlMs = issued.expiresIn > 0 ? issued.expiresIn * 1000 : 7 * 24 * 3600 * 1000;
  cached = { key, token: issued.token, expiresAt: now + Math.max(60_000, ttlMs - 60_000) };
  return issued.token;
}

/** Auth header helper for other agent calls (data sync); null when no account/token. */
export async function getAgentAuth(): Promise<{ baseUrl: string; token: string } | null> {
  const config = await getEffectiveConfig();
  if (!config) return null;
  const token = await resolveToken(config);
  if (!token) return null;
  return { baseUrl: config.baseUrl, token };
}

/** Best-effort upload of today's step count so the agent can answer "我今天走了多少步". */
export async function syncTodaySteps(steps: number, day?: string): Promise<boolean> {
  const config = await getEffectiveConfig();
  if (!config) return false;
  const payload = buildStepsPayload(steps, day);
  if (!payload) return false;
  const token = await resolveToken(config);
  if (!token) return false;
  return pushSteps(config.baseUrl, token, payload);
}
