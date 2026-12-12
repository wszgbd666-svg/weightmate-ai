import { nowIso, uid } from '../lib/id';
import type { KeyValueStore } from './localRepository';

/**
 * Offline write queue.
 *
 * Only *transport* failures are queued. A constraint violation or a validation
 * error must surface immediately — silently queueing it would mean the user sees
 * "saved" for a row that can never be saved.
 *
 * Ordering: FIFO by enqueue time, so an insert is replayed before the update that
 * refers to it. After a successful flush the caller reloads from the server, which
 * replaces any optimistic local rows with their persisted versions.
 */

export type QueueOpKind = 'insert' | 'update' | 'remove';

export interface QueuedOp {
  id: string;
  kind: QueueOpKind;
  entity: string;
  recordId: string;
  payload: unknown;
  createdAt: string;
  attempts: number;
  lastError: string | null;
}

/** Give up after this many attempts and keep the op visible as failed. */
export const MAX_ATTEMPTS = 3;

export interface FlushResult {
  synced: number;
  failed: number;
  remaining: number;
}

/**
 * True for errors worth retrying: network failures, timeouts, 5xx.
 * A 4xx or a Postgres constraint error is a permanent failure.
 */
export function isTransientError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();

  if (
    lower.includes('failed to fetch') ||
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('econnreset') ||
    lower.includes('enotfound') ||
    lower.includes('offline') ||
    lower.includes('connection')
  ) {
    return true;
  }

  // PostgREST surfaces status codes in the message; 5xx is retryable, 4xx is not.
  const status = /(?:status|code)[^0-9]{0,4}(\d{3})/i.exec(message);
  if (status) {
    const code = Number(status[1]);
    return code >= 500 || code === 429;
  }

  return false;
}

export class OfflineQueue {
  constructor(
    private readonly store: KeyValueStore,
    private readonly userId: string,
  ) {}

  private get key(): string {
    return `wm:v1:${this.userId}:outbox`;
  }

  private async read(): Promise<QueuedOp[]> {
    const raw = await this.store.getItem(this.key);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as QueuedOp[]) : [];
    } catch {
      return [];
    }
  }

  private async write(ops: QueuedOp[]): Promise<void> {
    await this.store.setItem(this.key, JSON.stringify(ops));
  }

  async size(): Promise<number> {
    return (await this.read()).length;
  }

  async list(): Promise<QueuedOp[]> {
    return this.read();
  }

  async enqueue(op: {
    kind: QueueOpKind;
    entity: string;
    recordId: string;
    payload: unknown;
    error?: unknown;
  }): Promise<QueuedOp> {
    const ops = await this.read();
    const entry: QueuedOp = {
      id: uid(),
      kind: op.kind,
      entity: op.entity,
      recordId: op.recordId,
      payload: op.payload,
      createdAt: nowIso(),
      attempts: 0,
      lastError: op.error instanceof Error ? op.error.message : op.error ? String(op.error) : null,
    };
    await this.write([...ops, entry]);
    return entry;
  }

  /**
   * Replays the queue in order.
   *
   * `apply` performs one operation and must throw on failure. An op that fails
   * transiently is retried up to MAX_ATTEMPTS; a permanent failure drops it from
   * the queue and is reported in `failed` so the UI can tell the user.
   */
  async flush(apply: (op: QueuedOp) => Promise<void>): Promise<FlushResult> {
    const ops = await this.read();
    if (ops.length === 0) return { synced: 0, failed: 0, remaining: 0 };

    const remaining: QueuedOp[] = [];
    let synced = 0;
    let failed = 0;

    for (const op of ops) {
      try {
        await apply(op);
        synced += 1;
      } catch (error) {
        const attempts = op.attempts + 1;
        const message = error instanceof Error ? error.message : String(error);

        if (isTransientError(error) && attempts < MAX_ATTEMPTS) {
          remaining.push({ ...op, attempts, lastError: message });
          continue;
        }
        // Permanent failure, or out of retries: drop it and count it as failed.
        failed += 1;
      }
    }

    await this.write(remaining);
    return { synced, failed, remaining: remaining.length };
  }

  async clear(): Promise<void> {
    await this.store.removeItem(this.key);
  }
}
