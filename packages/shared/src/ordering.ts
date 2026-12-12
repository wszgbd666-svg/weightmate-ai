import type { EntityKind, EntityMap } from './types';

/**
 * Canonical list ordering. Every repository implementation must return records
 * newest-first using exactly this comparator, so switching between device
 * storage and Postgres cannot change what the UI shows.
 *
 * Order: primary timestamp DESC → createdAt DESC → id DESC.
 * The id tiebreaker keeps the order stable when two rows share a timestamp,
 * which is common for bulk device imports.
 */
export const TIME_FIELD: Record<EntityKind, string> = {
  weight: 'measuredAt',
  measurement: 'measuredAt',
  food: 'consumedAt',
  exercise: 'startedAt',
  water: 'recordedAt',
  sleep: 'wakeAt',
};

type Sortable = { id: string; createdAt: string };

export function compareRecordsDesc<K extends EntityKind>(
  kind: K,
  a: EntityMap[K],
  b: EntityMap[K],
): number {
  const field = TIME_FIELD[kind];
  const at = String((a as unknown as Record<string, unknown>)[field as string] ?? '');
  const bt = String((b as unknown as Record<string, unknown>)[field as string] ?? '');
  if (at !== bt) return at < bt ? 1 : -1;

  const ac = (a as unknown as Sortable).createdAt ?? '';
  const bc = (b as unknown as Sortable).createdAt ?? '';
  if (ac !== bc) return ac < bc ? 1 : -1;

  const aid = (a as unknown as Sortable).id ?? '';
  const bid = (b as unknown as Sortable).id ?? '';
  return aid < bid ? 1 : aid > bid ? -1 : 0;
}

export function sortRecordsDesc<K extends EntityKind>(kind: K, rows: EntityMap[K][]): EntityMap[K][] {
  return [...rows].sort((a, b) => compareRecordsDesc(kind, a, b));
}
