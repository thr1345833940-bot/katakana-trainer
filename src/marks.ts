import type { Observation } from './model';

export type MarkEvent = Extract<Observation, { type: 'mark' }>;

export function latestMark(before: MarkEvent | undefined, change: MarkEvent): MarkEvent {
  if (!before) return change;
  const oldRevision = before.markRevision ?? 0;
  const newRevision = change.markRevision ?? 0;
  if (oldRevision !== newRevision) return oldRevision > newRevision ? before : change;
  const wasMarked = before.marked ?? true;
  const isMarked = change.marked ?? true;
  if (wasMarked !== isMarked) return wasMarked ? change : before;
  if (before.at !== change.at) return before.at > change.at ? before : change;
  return before.id > change.id ? before : change;
}
