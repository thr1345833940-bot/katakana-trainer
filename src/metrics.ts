import { wordLength } from './kana';
import { localDay, MAX_WORD_LENGTH, median, type Observation } from './model';

type Answer = Extract<Observation, { type: 'answer' }>;
export const STAT_RANGES = ['today', 'week', 'month', 'all'] as const;
export type StatRange = typeof STAT_RANGES[number];
export const RANGE_DAYS: Record<StatRange, number> = { today: 1, week: 7, month: 30, all: 0 };

export function withinRange(events: readonly Observation[], range: StatRange, now = new Date()) {
  if (range === 'all') return events;
  const last = localDay(now.getTime());
  const start = new Date(now);
  start.setDate(start.getDate() - RANGE_DAYS[range] + 1);
  const first = localDay(start.getTime());
  return events.filter(event => event.day >= first && event.day <= last);
}
export interface Rollup {
  ms: number;
  shown: number;
  answered: number;
  correct: number;
  correctMs: number[];
}

export function rollup(events: readonly Observation[]): Rollup {
  const summary: Rollup = { ms: 0, shown: 0, answered: 0, correct: 0, correctMs: [] };
  for (const event of events) {
    switch (event.type) {
      case 'time': summary.ms += event.ms; break;
      case 'show': summary.shown += 1; break;
      case 'answer':
        summary.answered += 1;
        if (event.hit) {
          summary.correct += 1;
          summary.correctMs.push(event.ms);
        }
        break;
    }
  }
  return summary;
}

export function daily(events: readonly Observation[], count: number, now = new Date()) {
  const buckets = new Map<string, Observation[]>();
  if (count === 0) {
    const days = new Set([localDay(now.getTime()), ...events.map(event => event.day)]);
    for (const day of [...days].sort()) buckets.set(day, []);
  }
  for (let offset = count - 1; offset >= 0; offset -= 1) {
    const d = new Date(now);
    d.setDate(d.getDate() - offset);
    buckets.set(localDay(d.getTime()), []);
  }
  for (const event of events) buckets.get(event.day)?.push(event);
  return [...buckets].map(([day, group]) => {
    let flashRecognized = 0;
    let flashTimeouts = 0;
    for (const event of group) {
      if (event.type === 'flash') {
        if (event.result === 'recognized') flashRecognized += 1;
        else flashTimeouts += 1;
      }
    }
    return { day, ...rollup(group), flashRecognized, flashTimeouts };
  });
}

export function byItem(events: readonly Observation[], kind: 'kana' | 'words') {
  const buckets = new Map<string, Observation[]>();
  for (const event of events) {
    if (event.type === 'time' || (kind === 'kana') !== (event.kind === 'kana')) continue;
    const bucket = buckets.get(event.item);
    if (bucket) bucket.push(event);
    else buckets.set(event.item, [event]);
  }
  return new Map([...buckets].map(([item, group]) => {
    const summary = rollup(group);
    return [item, { ...summary, median: median(summary.correctMs), marked: group.some((event) => event.type === 'mark') }];
  }));
}

export function byDifficulty(answers: readonly Answer[]) {
  return [
    { label: '1–2 字符', range: [1, 2] },
    { label: '3–4 字符', range: [3, 4] },
    { label: '5–7 字符', range: [5, 7] },
    { label: '8 字符以上', range: [8, MAX_WORD_LENGTH] },
  ].map(({ label, range }) => ({
    label, minLength: range[0], maxLength: range[1], ...rollup(answers.filter((event) => event.kind !== 'kana' &&
      wordLength(event.item) >= range[0] && wordLength(event.item) <= range[1])),
  }));
}

export function topConfusions(answers: readonly Answer[]) {
  const counts = new Map<string, number>();
  for (const answer of answers) {
    for (const [expected, actual] of answer.confusions) {
      const key = expected + ' → ' + actual;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
}
