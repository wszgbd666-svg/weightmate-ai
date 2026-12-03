/**
 * Minimal `expect` adapter over node:assert so the test bodies read like the
 * familiar spec style while everything actually executes on the Node test runner.
 * We use node:test because this project must run in CI without extra native deps.
 */
import assert from 'node:assert/strict';

type Matcher = {
  toBe: (expected: unknown) => void;
  toEqual: (expected: unknown) => void;
  toBeNull: () => void;
  toBeCloseTo: (expected: number, digits?: number) => void;
  toBeGreaterThan: (expected: number) => void;
  toBeLessThan: (expected: number) => void;
  toHaveLength: (expected: number) => void;
  toMatch: (pattern: RegExp) => void;
  toMatchObject: (expected: Record<string, unknown>) => void;
  not: { toBe: (expected: unknown) => void; toBeNull: () => void };
};

function partialMatch(actual: unknown, expected: unknown, path = '$'): string | null {
  if (expected === null || typeof expected !== 'object') {
    return Object.is(actual, expected) ? null : `${path}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return `${path}: expected an array`;
    if (actual.length !== expected.length) return `${path}: expected length ${expected.length}, got ${actual.length}`;
    for (let i = 0; i < expected.length; i += 1) {
      const issue = partialMatch(actual[i], expected[i], `${path}[${i}]`);
      if (issue) return issue;
    }
    return null;
  }
  if (typeof actual !== 'object' || actual === null) return `${path}: expected an object`;
  for (const [key, value] of Object.entries(expected as Record<string, unknown>)) {
    const issue = partialMatch((actual as Record<string, unknown>)[key], value, `${path}.${key}`);
    if (issue) return issue;
  }
  return null;
}

export function expect(actual: unknown, message?: string): Matcher {
  const hint = message ? ` (${message})` : '';
  return {
    toBe: (expected) => assert.strictEqual(actual, expected, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}${hint}`),
    toEqual: (expected) => assert.deepStrictEqual(actual, expected, `deep equality failed${hint}`),
    toBeNull: () => assert.strictEqual(actual, null, `expected null, got ${JSON.stringify(actual)}${hint}`),
    toBeCloseTo: (expected, digits = 2) =>
      assert.ok(
        Math.abs(Number(actual) - expected) < 10 ** -digits / 2,
        `expected ${expected} ± ${10 ** -digits / 2}, got ${String(actual)}${hint}`,
      ),
    toBeGreaterThan: (expected) => assert.ok(Number(actual) > expected, `expected > ${expected}, got ${String(actual)}${hint}`),
    toBeLessThan: (expected) => assert.ok(Number(actual) < expected, `expected < ${expected}, got ${String(actual)}${hint}`),
    toHaveLength: (expected) =>
      assert.strictEqual((actual as { length: number }).length, expected, `expected length ${expected}${hint}`),
    toMatch: (pattern) => assert.match(String(actual), pattern),
    toMatchObject: (expected) => {
      const issue = partialMatch(actual, expected);
      assert.strictEqual(issue, null, issue ?? '');
    },
    not: {
      toBe: (expected) => assert.notStrictEqual(actual, expected, `expected value to differ from ${JSON.stringify(expected)}${hint}`),
      toBeNull: () => assert.notStrictEqual(actual, null, `expected a non-null value${hint}`),
    },
  };
}

export { describe, it } from 'node:test';
