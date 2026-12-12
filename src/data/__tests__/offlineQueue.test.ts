import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isTransientError, MAX_ATTEMPTS, OfflineQueue } from '../offlineQueue';
import { MemoryStore } from './fakeSupabase';

const makeQueue = () => new OfflineQueue(new MemoryStore(), 'u1');

describe('isTransientError', () => {
  it('treats transport failures as retryable', () => {
    for (const message of [
      'TypeError: Failed to fetch',
      'Network request failed',
      'timeout of 10000ms exceeded',
      'read ECONNRESET',
      'getaddrinfo ENOTFOUND db.example.com',
      'the client is offline',
    ]) {
      assert.equal(isTransientError(new Error(message)), true, message);
    }
  });

  it('treats 5xx and 429 as retryable', () => {
    assert.equal(isTransientError(new Error('status 503')), true);
    assert.equal(isTransientError(new Error('code: 429')), true);
  });

  it('treats validation and constraint failures as permanent', () => {
    assert.equal(
      isTransientError(new Error('duplicate key value violates unique constraint "uq_food_external_id"')),
      false,
    );
    assert.equal(isTransientError(new Error('violates check constraint "weight_records_weight_kg_check"')), false);
    assert.equal(isTransientError(new Error('row-level security policy violation')), false);
    assert.equal(isTransientError(new Error('status 400')), false);
  });
});

describe('OfflineQueue', () => {
  it('starts empty and reports its size', async () => {
    const queue = makeQueue();
    assert.equal(await queue.size(), 0);
    assert.deepEqual(await queue.list(), []);
  });

  it('enqueues in FIFO order', async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'a', payload: { weightKg: 80 } });
    await queue.enqueue({ kind: 'insert', entity: 'water', recordId: 'b', payload: { volumeMl: 250 } });
    await queue.enqueue({ kind: 'update', entity: 'weight', recordId: 'a', payload: { weightKg: 79 } });

    const ops = await queue.list();
    assert.deepEqual(ops.map((o) => o.recordId), ['a', 'b', 'a']);
    assert.deepEqual(ops.map((o) => o.kind), ['insert', 'insert', 'update']);
    assert.equal(await queue.size(), 3);
  });

  it('records the original error message for diagnostics', async () => {
    const queue = makeQueue();
    await queue.enqueue({
      kind: 'insert',
      entity: 'food',
      recordId: 'x',
      payload: {},
      error: new Error('Failed to fetch'),
    });
    assert.equal((await queue.list())[0]?.lastError, 'Failed to fetch');
    assert.equal((await queue.list())[0]?.attempts, 0);
  });

  it('clears everything when every op succeeds', async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'a', payload: {} });
    await queue.enqueue({ kind: 'insert', entity: 'water', recordId: 'b', payload: {} });

    const applied: string[] = [];
    const result = await queue.flush(async (op) => {
      applied.push(op.recordId);
    });

    assert.deepEqual(applied, ['a', 'b'], 'replays in order');
    assert.deepEqual(result, { synced: 2, failed: 0, remaining: 0 });
    assert.equal(await queue.size(), 0);
  });

  it('keeps transiently failing ops and increments attempts', async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'a', payload: {} });

    const result = await queue.flush(async () => {
      throw new Error('Network request failed');
    });

    assert.deepEqual(result, { synced: 0, failed: 0, remaining: 1 });
    const ops = await queue.list();
    assert.equal(ops[0]?.attempts, 1);
    assert.equal(ops[0]?.lastError, 'Network request failed');
  });

  it(`drops an op after ${MAX_ATTEMPTS} transient failures`, async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'a', payload: {} });

    for (let i = 0; i < MAX_ATTEMPTS; i += 1) {
      await queue.flush(async () => {
        throw new Error('timeout');
      });
    }

    assert.equal(await queue.size(), 0, 'op is abandoned once retries run out');

    const last = await queue.flush(async () => {
      throw new Error('timeout');
    });
    assert.equal(last.remaining, 0);
  });

  it('drops a permanently failing op immediately', async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'food', recordId: 'a', payload: {} });

    const result = await queue.flush(async () => {
      throw new Error('violates check constraint "food_records_kcal_check"');
    });

    assert.deepEqual(result, { synced: 0, failed: 1, remaining: 0 });
    assert.equal(await queue.size(), 0);
  });

  it('continues past a failure instead of blocking the queue', async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'bad', payload: {} });
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'good', payload: {} });

    const result = await queue.flush(async (op) => {
      if (op.recordId === 'bad') throw new Error('violates check constraint');
    });

    assert.equal(result.synced, 1);
    assert.equal(result.failed, 1);
    assert.equal(await queue.size(), 0);
  });

  it('clear() empties the outbox', async () => {
    const queue = makeQueue();
    await queue.enqueue({ kind: 'insert', entity: 'weight', recordId: 'a', payload: {} });
    await queue.clear();
    assert.equal(await queue.size(), 0);
  });

  it('survives a corrupted outbox payload', async () => {
    const store = new MemoryStore();
    await store.setItem('wm:v1:u1:outbox', 'not json{{');
    const queue = new OfflineQueue(store, 'u1');
    assert.equal(await queue.size(), 0, 'corrupt data degrades to an empty queue');
  });

  it('keeps each user outbox isolated', async () => {
    const store = new MemoryStore();
    const a = new OfflineQueue(store, 'user-a');
    const b = new OfflineQueue(store, 'user-b');
    await a.enqueue({ kind: 'insert', entity: 'weight', recordId: 'a1', payload: {} });

    assert.equal(await a.size(), 1);
    assert.equal(await b.size(), 0);
  });
});
