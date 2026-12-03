/**
 * In-memory stand-in for `supabase-js` that reproduces the PostgREST semantics the
 * repositories depend on — in particular "UPDATE only writes the columns present
 * in the payload". This is what makes the contract tests able to catch Bug 1
 * without a live database.
 */

type Row = Record<string, unknown>;

interface OrderSpec {
  column: string;
  ascending: boolean;
}

export interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

export class FakeSupabaseClient {
  readonly tables = new Map<string, Row[]>();
  readonly rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
  seq = 0;

  nextId(): string {
    this.seq += 1;
    return `id-${String(this.seq).padStart(4, '0')}`;
  }

  nextTimestamp(): string {
    const base = Date.UTC(2026, 0, 1, 0, 0, 0);
    return new Date(base + this.seq * 1000).toISOString();
  }

  table(name: string): Row[] {
    let rows = this.tables.get(name);
    if (!rows) {
      rows = [];
      this.tables.set(name, rows);
    }
    return rows;
  }

  from(table: string): FakeQuery {
    return new FakeQuery(this, table);
  }

  /** Mirrors public.set_active_goal: deactivate current, insert new, atomically. */
  async rpc(name: string, args: Record<string, unknown>): Promise<QueryResult> {
    this.rpcCalls.push({ name, args });
    if (name !== 'set_active_goal') {
      return { data: null, error: { message: `unknown rpc ${name}` } };
    }
    const goals = this.table('health_goals');
    for (const goal of goals) {
      if (goal.is_active === true) goal.is_active = false;
    }
    this.seq += 1;
    const row: Row = {
      id: this.nextId(),
      user_id: 'u1',
      type: args.p_type,
      start_weight_kg: args.p_start_weight_kg ?? null,
      target_weight_kg: args.p_target_weight_kg ?? null,
      target_date: args.p_target_date ?? null,
      weekly_rate_kg: args.p_weekly_rate_kg ?? null,
      is_active: true,
      created_at: this.nextTimestamp(),
      updated_at: this.nextTimestamp(),
    };
    goals.push(row);
    return { data: row, error: null };
  }
}

export class FakeQuery implements PromiseLike<QueryResult> {
  private filters: { column: string; value: unknown }[] = [];
  private orders: OrderSpec[] = [];
  private limitCount: number | null = null;
  private rangeSpec: { from: number; to: number } | null = null;
  private operation: 'select' | 'insert' | 'update' | 'delete' | 'upsert' = 'select';
  private payload: Row | null = null;
  private conflictColumns: string[] = [];

  constructor(
    private readonly client: FakeSupabaseClient,
    private readonly tableName: string,
  ) {}

  select(): this {
    return this;
  }

  eq(column: string, value: unknown): this {
    this.filters.push({ column, value });
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    this.orders.push({ column, ascending: options?.ascending !== false });
    return this;
  }

  limit(count: number): this {
    this.limitCount = count;
    return this;
  }

  /** PostgREST inclusive range, used by the paginated list(). */
  range(from: number, to: number): this {
    this.rangeSpec = { from, to };
    return this;
  }

  insert(payload: Row): this {
    this.operation = 'insert';
    this.payload = payload;
    return this;
  }

  update(payload: Row): this {
    this.operation = 'update';
    this.payload = payload;
    return this;
  }

  upsert(payload: Row, options?: { onConflict?: string }): this {
    this.operation = 'upsert';
    this.payload = payload;
    this.conflictColumns = (options?.onConflict ?? 'id').split(',').map((c) => c.trim());
    return this;
  }

  delete(): this {
    this.operation = 'delete';
    return this;
  }

  private matches(row: Row): boolean {
    return this.filters.every((f) => row[f.column] === f.value);
  }

  private sort(rows: Row[]): Row[] {
    return [...rows].sort((a, b) => {
      for (const order of this.orders) {
        const av = String(a[order.column] ?? '');
        const bv = String(b[order.column] ?? '');
        if (av === bv) continue;
        const cmp = av < bv ? -1 : 1;
        return order.ascending ? cmp : -cmp;
      }
      return 0;
    });
  }

  private execute(): QueryResult {
    const rows = this.client.table(this.tableName);

    if (this.operation === 'insert') {
      this.client.seq += 1;
      const row: Row = {
        id: this.client.nextId(),
        created_at: this.client.nextTimestamp(),
        ...(this.payload ?? {}),
      };
      rows.push(row);
      return { data: [row], error: null };
    }

    if (this.operation === 'upsert') {
      const payload = this.payload ?? {};
      const existing = rows.find((row) =>
        this.conflictColumns.every((column) => row[column] === payload[column]),
      );
      if (existing) {
        Object.assign(existing, payload);
        return { data: [existing], error: null };
      }
      this.client.seq += 1;
      const row: Row = {
        id: this.client.nextId(),
        created_at: this.client.nextTimestamp(),
        ...payload,
      };
      rows.push(row);
      return { data: [row], error: null };
    }

    if (this.operation === 'update') {
      const targets = rows.filter((row) => this.matches(row));
      if (targets.length === 0) return { data: null, error: { message: 'no rows matched' } };
      // PostgREST only touches the columns present in the payload.
      for (const row of targets) Object.assign(row, this.payload ?? {});
      return { data: targets, error: null };
    }

    if (this.operation === 'delete') {
      const keep = rows.filter((row) => !this.matches(row));
      const removed = rows.length - keep.length;
      this.client.tables.set(this.tableName, keep);
      return { data: removed > 0 ? [{ id: 'deleted' }] : null, error: null };
    }

    const matched = rows.filter((row) => this.matches(row));
    const sorted = this.sort(matched);
    if (this.rangeSpec) {
      return { data: sorted.slice(this.rangeSpec.from, this.rangeSpec.to + 1), error: null };
    }
    const limited = this.limitCount === null ? sorted : sorted.slice(0, this.limitCount);
    return { data: limited, error: null };
  }

  async single(): Promise<QueryResult> {
    const result = this.execute();
    const rows = Array.isArray(result.data) ? (result.data as Row[]) : [];
    if (rows.length !== 1) return { data: null, error: { message: 'expected exactly one row' } };
    return { data: rows[0], error: null };
  }

  async maybeSingle(): Promise<QueryResult> {
    const result = this.execute();
    const rows = Array.isArray(result.data) ? (result.data as Row[]) : [];
    return { data: rows[0] ?? null, error: null };
  }

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.execute()).then(onfulfilled, onrejected);
  }
}

/** Simple in-memory KeyValueStore so LocalRepository can run outside React Native. */
export class MemoryStore {
  readonly data = new Map<string, string>();

  async getItem(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }

  async setItem(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }

  async removeItem(key: string): Promise<void> {
    this.data.delete(key);
  }

  async getAllKeys(): Promise<readonly string[]> {
    return [...this.data.keys()];
  }

  async multiRemove(keys: readonly string[]): Promise<void> {
    for (const key of keys) this.data.delete(key);
  }
}
