const counts = new Map<string, number>();
const MAX_KEYS = 20_000;

/**
 * Stands in when Redis is missing or down. Each server process counts for itself, so the real limit is
 * looser than the shared one, but never absent. Keys hold their time window, so the oldest go first.
 */
export function isWithinMemoryLimit(key: string, limit: number): boolean {
  const count = (counts.get(key) ?? 0) + 1;
  counts.delete(key);
  counts.set(key, count);
  if (counts.size > MAX_KEYS) counts.delete(counts.keys().next().value!);
  return count <= limit;
}
