import { collectDetails } from './import-words';
import { latestMark, type MarkEvent } from './marks';
import { median, msLabel, SMART_SOURCES, type Config, type Lexicon, type Library, type Observation,
  type SmartSource, type UntrainedScope, type Vocabulary } from './model';
import { publicCategoryWords, responseTarget } from './training';

export const SMART_LABELS: Record<SmartSource, string> = {
  marked: '已标记词汇', errors: '易错词汇', slow: '识别缓慢', timeouts: '经常超时',
  unseen: '尚未曝光', untested: '尚未测试',
};

export const SMART_DESCRIPTION: Record<SmartSource, string> = {
  marked: '手动标记的词汇，可随时取消。',
  errors: '至少误答两次且错误率达到 25% 的词汇。',
  slow: '至少有两次正确作答，且中位耗时高于相同词长的参考值 25% 的词汇。',
  timeouts: '同一限时下至少练习两次且超时达到一半的词汇。限时缺失的记录不参与计算。',
  unseen: '在选定范围中还没有曝光记录的词汇。',
  untested: '在选定范围中还没有做过单词选择题的词汇。',
};

interface Activity {
  shown: number;
  answered: number;
  wrong: number;
  correctMs: number[];
}

interface TimeoutGroup { limit: number; attempts: number; timeouts: number }
export interface SmartEntry { word: string; reason?: string; priority: number }

export class SmartVocabulary {
  readonly marks = new Map<string, MarkEvent>();
  readonly activity = new Map<string, Activity>();
  private flash = new Map<string, Map<number, TimeoutGroup>>();
  private results = new Map<string, SmartEntry[]>();
  readonly customDetails: ReturnType<typeof collectDetails>;

  constructor(events: readonly Observation[], private readonly lexicon: Lexicon, private readonly libraries: readonly Library[]) {
    this.customDetails = collectDetails(libraries);
    for (const event of events) {
      if (event.type === 'time' || event.kind !== 'real') continue;
      if (event.type === 'mark') {
        this.marks.set(event.item, latestMark(this.marks.get(event.item), event));
        continue;
      }
      if (event.type === 'flash') {
        if (event.targetMs === undefined) continue;
        const grouped = this.flash.get(event.item) ?? new Map<number, TimeoutGroup>();
        const group = grouped.get(event.targetMs) ?? { limit: event.targetMs, attempts: 0, timeouts: 0 };
        group.attempts += 1;
        if (event.result === 'timeout') group.timeouts += 1;
        grouped.set(group.limit, group);
        this.flash.set(event.item, grouped);
        continue;
      }
      const activity = this.activity.get(event.item) ?? { shown: 0, answered: 0, wrong: 0, correctMs: [] };
      if (event.type === 'show') activity.shown += 1;
      else if (event.mode === 'word') {
        activity.answered += 1;
        if (event.hit) activity.correctMs.push(event.ms);
        else activity.wrong += 1;
      }
      this.activity.set(event.item, activity);
    }
  }

  entries(source: SmartSource, scope?: UntrainedScope): readonly SmartEntry[] {
    const key = source + JSON.stringify(scope ?? null);
    const cached = this.results.get(key);
    if (cached) return cached;
    const entries: SmartEntry[] = [];
    if (source === 'marked') {
      for (const [word, mark] of this.marks) {
        if (mark.marked === false) continue;
        entries.push({ word, priority: mark.at });
      }
    } else if (source === 'timeouts') {
      for (const [word, groups] of this.flash) {
        const matching = [...groups.values()].filter(group =>
          group.attempts >= 2 && group.timeouts / group.attempts >= 0.5).sort((a, b) => b.limit - a.limit);
        if (matching.length) {
          const { limit, attempts, timeouts } = matching[0];
          entries.push({ word, priority: limit, reason: `${limit / 1000} 秒限时 · ${timeouts}/${attempts} 次超时` });
        }
      }
    } else if (source === 'unseen' || source === 'untested') {
      const pool = scope?.type === 'library' ? this.libraries.find(item => item.id === scope.id)?.words ?? []
        : publicCategoryWords(this.lexicon, scope?.category);
      for (const word of pool) {
        const item = this.activity.get(word);
        if (!(source === 'unseen' ? item?.shown : item?.answered)) entries.push({ word, priority: 0 });
      }
    } else {
      for (const [word, item] of this.activity) {
        if (source === 'errors' && item.wrong >= 2 && item.wrong / item.answered >= 0.25) {
          entries.push({ word, priority: item.wrong / item.answered, reason: `${item.wrong}/${item.answered} 次误答` });
        } else if (source === 'slow' && item.correctMs.length >= 2) {
          const speed = median(item.correctMs)!;
          const relative = speed / responseTarget(word, 'real');
          if (relative >= 1.25) entries.push({ word, priority: relative,
            reason: `${msLabel(speed)} · ${item.correctMs.length} 次正确` });
        }
      }
    }
    entries.sort((a, b) => b.priority - a.priority || a.word.localeCompare(b.word, 'ja'));
    this.results.set(key, entries);
    return entries;
  }

  words(config: Config) {
    const sources = config.smartSources ?? [];
    return SMART_SOURCES.filter(source => sources.includes(source))
      .flatMap(source => this.entries(source, config.untrainedScope).map(entry => entry.word));
  }

  performance(word: string) {
    const activity = this.activity.get(word);
    const speed = median(activity?.correctMs ?? []);
    const mistakes = activity?.answered ? activity.wrong / activity.answered : 0;
    return mistakes * 5 + (speed ? Math.max(0, speed / responseTarget(word, 'real') - 1) : 0);
  }

  vocabulary(words: string[]): Vocabulary {
    const details: NonNullable<Vocabulary['details']> = {};
    for (const word of words) {
      const custom = this.customDetails?.[word];
      const entry = this.lexicon.details?.[word];
      const meanings = custom?.meanings.length ? custom.meanings : entry?.chineseMeanings ?? [];
      const origins = custom?.origins.length ? custom.origins : entry?.origins ?? [];
      if (meanings.length || origins.length) details[word] = { meanings, origins };
    }
    return { words, details };
  }
}
