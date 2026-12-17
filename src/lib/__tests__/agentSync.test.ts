/**
 * Agent bridge helpers: validation, throttling and the token/steps HTTP calls
 * (with an injected fake fetch, no network).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildStepsPayload,
  fetchAgentToken,
  normalizeAgentBaseUrl,
  pushSteps,
  shouldSyncSteps,
  STEP_SYNC_MIN_INTERVAL_MS,
} from '../agentSync';

describe('normalizeAgentBaseUrl', () => {
  it('accepts absolute http(s) URLs and strips trailing slashes', () => {
    assert.equal(normalizeAgentBaseUrl('https://app.zhinengzhuli.xyz/agent/'), 'https://app.zhinengzhuli.xyz/agent');
    assert.equal(normalizeAgentBaseUrl(' http://127.0.0.1:8003 '), 'http://127.0.0.1:8003');
  });
  it('rejects empty and non-http values', () => {
    assert.equal(normalizeAgentBaseUrl(''), null);
    assert.equal(normalizeAgentBaseUrl(undefined), null);
    assert.equal(normalizeAgentBaseUrl('app.zhinengzhuli.xyz/agent'), null);
    assert.equal(normalizeAgentBaseUrl('ftp://example.com'), null);
  });
});

describe('buildStepsPayload', () => {
  it('rounds and keeps steps within the server bounds', () => {
    assert.deepEqual(buildStepsPayload(4321.6), { steps: 4322 });
    assert.deepEqual(buildStepsPayload(0), { steps: 0 });
    assert.deepEqual(buildStepsPayload(100, '2026-12-17'), { steps: 100, day: '2026-12-17' });
  });
  it('rejects negative, absurd or non-finite values', () => {
    assert.equal(buildStepsPayload(-1), null);
    assert.equal(buildStepsPayload(200001), null);
    assert.equal(buildStepsPayload(Number.NaN), null);
  });
});

describe('shouldSyncSteps', () => {
  it('syncs the first positive reading', () => {
    assert.equal(shouldSyncSteps(null, 1200, 1000), true);
  });
  it('never syncs zero or invalid readings', () => {
    assert.equal(shouldSyncSteps(null, 0, 1000), false);
    assert.equal(shouldSyncSteps(null, Number.NaN, 1000), false);
  });
  it('throttles unchanged or too-frequent updates', () => {
    const prev = { steps: 1200, at: 1000 };
    assert.equal(shouldSyncSteps(prev, 1200, 1000 + STEP_SYNC_MIN_INTERVAL_MS * 5), false);
    assert.equal(shouldSyncSteps(prev, 1500, 1000 + 30_000), false);
    assert.equal(shouldSyncSteps(prev, 1500, 1000 + STEP_SYNC_MIN_INTERVAL_MS), true);
  });
});

function fakeFetch(handler: (url: string, init?: RequestInit) => { ok: boolean; json?: unknown }) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    const res = handler(url, init);
    return {
      ok: res.ok,
      json: async () => res.json ?? {},
    } as unknown as Response;
  }) as typeof fetch;
  return { impl, calls };
}

describe('fetchAgentToken / pushSteps', () => {
  it('posts the username and returns the parsed token', async () => {
    const { impl, calls } = fakeFetch(() => ({ ok: true, json: { token: 'tok-1', expires_in: 604800 } }));
    const issued = await fetchAgentToken('https://agent.example/agent', 'demo', impl);
    assert.deepEqual(issued, { token: 'tok-1', expiresIn: 604800 });
    assert.equal(calls[0]!.url, 'https://agent.example/agent/api/auth/token');
    assert.equal(calls[0]!.init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { username: 'demo' });
  });

  it('returns null on HTTP or network failure instead of throwing', async () => {
    const failing = fakeFetch(() => ({ ok: false }));
    assert.equal(await fetchAgentToken('https://agent.example', 'demo', failing.impl), null);
    const throwing = (async () => { throw new Error('offline'); }) as unknown as typeof fetch;
    assert.equal(await fetchAgentToken('https://agent.example', 'demo', throwing), null);
  });

  it('puts steps with the bearer token', async () => {
    const { impl, calls } = fakeFetch(() => ({ ok: true }));
    const ok = await pushSteps('https://agent.example/agent', 'tok-1', { steps: 4321 }, impl);
    assert.equal(ok, true);
    assert.equal(calls[0]!.url, 'https://agent.example/agent/api/steps');
    assert.equal(calls[0]!.init?.method, 'PUT');
    const headers = calls[0]!.init?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer tok-1');
    assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), { steps: 4321 });
  });

  it('reports false when the server rejects the upload', async () => {
    const { impl } = fakeFetch(() => ({ ok: false }));
    assert.equal(await pushSteps('https://agent.example/agent', 'tok-1', { steps: 10 }, impl), false);
  });
});
