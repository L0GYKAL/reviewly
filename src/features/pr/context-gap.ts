export type Direction = "up" | "down";
export type Expansion = Record<Direction, number>;

export const CONTEXT_BATCH_SIZE = 20;

// Down starts immediately after the previous hunk. Up ends just before the next.
// Keep the two slices disjoint even when the last batch is shorter than requested.
export function contextWindow(total: number | null, requested?: Expansion) {
  const available = total ?? 0;
  const down = Math.min(requested?.down ?? 0, available);
  const up = Math.min(requested?.up ?? 0, available - down);
  return {
    down,
    up,
    upStart: available - up,
    count: down + up,
    remaining: total == null ? null : available - down - up,
  };
}
