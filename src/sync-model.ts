import { DEFAULT_PREFERENCES, MODES, defaultConfig, type Config, type Library, type Observation, type Preferences } from './model';
import type { Snapshot } from './storage';

export interface Deletions {
  deletedLibraries: string[];
  deletedWords: Record<string, string[]>;
}

export interface PersonalState extends Deletions {
  preferences: Preferences;
  libraries: Library[];
}

export type EditableState = Pick<PersonalState, 'preferences' | 'libraries'> & Partial<Deletions>;

export interface TrainingBatch { month: string; id: string; bytes: number; format?: 2 }
export interface CloudHead { revision: number; personal: PersonalState; batches: TrainingBatch[] }
export interface CloudSession { accountId: string; token: string; expiresAt: number }
export interface SyncCheckpoint {
  head: CloudHead;
  syncedAt: number;
  conflictBackup?: Pick<Snapshot, 'preferences' | 'libraries'>;
}

export function emptyPersonal(): PersonalState {
  return { preferences: DEFAULT_PREFERENCES, libraries: [], deletedLibraries: [], deletedWords: {} };
}

export function emptyHead(): CloudHead {
  return { revision: 0, personal: emptyPersonal(), batches: [] };
}

export function viewingData({ preferences, libraries }: Pick<Snapshot, 'preferences' | 'libraries'>) {
  const configs = Object.fromEntries(MODES.flatMap(mode => {
    const stored = preferences.configs[mode];
    if (!stored) return [];
    const {
      minutes, seconds, minLength, maxLength, ratio, publicCategory, libraryIds,
      wordMix, direction, font, size, lineGap, density, smartSources, untrainedScope,
    } = stored;
    const config: Config = {
      minutes, seconds, minLength, maxLength, ratio, publicCategory, libraryIds,
      wordMix, direction, font, size, lineGap, density, smartSources, untrainedScope,
    };
    return [[mode, config]];
  }));
  const vocabulary = libraries.map(({ id, name, words, updatedAt, details }) => {
    const entries = details && Object.fromEntries(Object.entries(details).map(([word, { meanings, origins }]) => [
      word, { meanings, origins: origins.map(({ language, word, ipa, partial, wasei }) => ({ language, word, ipa, partial, wasei })) },
    ]));
    return { id, name, words, updatedAt, ...(entries ? { details: entries } : {}) };
  });
  return {
    preferences: {
      theme: preferences.theme, lastMode: preferences.lastMode, configs,
      flashAutoSpeech: preferences.flashAutoSpeech, flowAutoSpeech: preferences.flowAutoSpeech,
    },
    libraries: vocabulary.sort((a, b) => a.id.localeCompare(b.id)),
  };
}

export function sameData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((value, index) => sameData(value, right[index]));
  }
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  return Object.keys(a).every(key => sameData(a[key], Object.hasOwn(b, key) ? b[key] : undefined)) &&
    Object.keys(b).every(key => sameData(b[key], Object.hasOwn(a, key) ? a[key] : undefined));
}

/** Merge durable local edits since the last observed server state. */
export function mergePersonal(
  base: PersonalState,
  local: EditableState,
  remote: PersonalState,
  keepNewLocalEdits = false,
): { personal: PersonalState; conflicts: boolean } {
  let conflicts = false;
  function choose<T>(before: T, ours: T, theirs: T): T {
    if (sameData(before, ours)) return theirs;
    if (sameData(before, theirs) || sameData(ours, theirs)) return ours;
    conflicts = true;
    return keepNewLocalEdits ? ours : theirs;
  }

  const preferences: Preferences = {
    theme: choose(base.preferences.theme, local.preferences.theme, remote.preferences.theme),
    lastMode: choose(base.preferences.lastMode, local.preferences.lastMode, remote.preferences.lastMode),
    configs: {},
    flashAutoSpeech: choose(base.preferences.flashAutoSpeech, local.preferences.flashAutoSpeech, remote.preferences.flashAutoSpeech),
    flowAutoSpeech: choose(base.preferences.flowAutoSpeech, local.preferences.flowAutoSpeech, remote.preferences.flowAutoSpeech),
  };
  for (const mode of MODES) {
    const baseConfig = base.preferences.configs[mode];
    const localConfig = local.preferences.configs[mode];
    const remoteConfig = remote.preferences.configs[mode];
    if (!baseConfig && !localConfig && !remoteConfig) continue;
    if (!localConfig && !remoteConfig) continue;
    const defaults = defaultConfig(mode);
    const original = baseConfig ?? defaults;
    const mine = localConfig ?? defaults;
    const current = remoteConfig ?? defaults;
    const keys = new Set([...Object.keys(original), ...Object.keys(mine), ...Object.keys(current)]) as Set<keyof Config>;
    // The explicit return preserves newer selections and independent display settings.
    const config = Object.fromEntries([...keys].map(key => [key, choose(original[key], mine[key], current[key])])) as unknown as Config;
    if (config.publicCategory) { config.ratio = 0; config.wordMix = 'real'; }
    if (config.minLength > config.maxLength) config.maxLength = config.minLength;
    preferences.configs[mode] = config;
  }

  const previousLibraries = new Map(base.libraries.map(library => [library.id, library]));
  const ourLibraries = new Map(local.libraries.map(library => [library.id, library]));
  const theirLibraries = new Map(remote.libraries.map(library => [library.id, library]));
  const deletedLibraries = new Set([...base.deletedLibraries, ...remote.deletedLibraries, ...(local.deletedLibraries ?? [])]);
  const deletedWords = new Map(Object.entries(remote.deletedWords));
  for (const [id, words] of Object.entries(local.deletedWords ?? {})) {
    deletedWords.set(id, [...new Set([...(deletedWords.get(id) ?? []), ...words])]);
  }
  const libraries: Library[] = [];
  const ids = new Set([...theirLibraries.keys(), ...ourLibraries.keys(), ...previousLibraries.keys()]);
  for (const id of ids) {
    const before = previousLibraries.get(id);
    const ours = ourLibraries.get(id);
    const theirs = theirLibraries.get(id);
    if (before && (!ours || !theirs)) deletedLibraries.add(id);
    if (deletedLibraries.has(id)) {
      if (ours && !sameData(ours, before)) conflicts = true;
      deletedWords.delete(id);
      continue;
    }
    if (!ours || !theirs) {
      const library = ours ?? theirs;
      const removed = new Set(deletedWords.get(id));
      if (library && removed.size) {
        libraries.push({
          ...library, words: library.words.filter(word => !removed.has(word)),
          ...(library.details ? { details: Object.fromEntries(Object.entries(library.details)
            .filter(([word]) => !removed.has(word))) } : {}),
        });
      } else if (library) libraries.push(library);
      continue;
    }

    const previous = new Set(before?.words);
    const ourWords = new Set(ours.words);
    const theirWords = new Set(theirs.words);
    const removed = new Set(deletedWords.get(id));
    const observedRemoved = new Set(Object.hasOwn(base.deletedWords, id) ? base.deletedWords[id] : []);
    for (const word of previous) {
      if (!ourWords.has(word) || !theirWords.has(word)) removed.add(word);
    }
    for (const word of ourWords) {
      // A deliberate re-add can only follow observation of the deletion.
      if (observedRemoved.has(word) && !previous.has(word)) removed.delete(word);
    }

    const order = sameData(theirs.words, before?.words) ? [ours.words, theirs.words] : [theirs.words, ours.words];
    const words = [...new Set(order.flat())].filter(word => {
      if (!removed.has(word)) return true;
      if (ourWords.has(word) && (!previous.has(word) || !sameData(ours.details?.[word], before?.details?.[word]))) {
        conflicts = true;
      }
      return false;
    });
    const details = Object.fromEntries(words.flatMap(word => {
      const prior = before?.details?.[word];
      const mine = ours.details?.[word];
      const other = theirs.details?.[word];
      const meanings = choose(prior?.meanings, mine?.meanings, other?.meanings) ?? [];
      const origins = choose(prior?.origins, mine?.origins, other?.origins) ?? [];
      return meanings.length || origins.length ? [[word, { meanings, origins }]] : [];
    }));
    if (removed.size) deletedWords.set(id, [...removed].sort());
    else deletedWords.delete(id);
    libraries.push({
      id,
      name: choose(before?.name, ours.name, theirs.name) ?? theirs.name,
      updatedAt: Math.max(ours.updatedAt, theirs.updatedAt),
      words,
      ...(Object.keys(details).length ? { details } : {}),
    });
  }

  const activeLibraries = new Set(libraries.map(library => library.id));
  for (const id of deletedWords.keys()) if (!activeLibraries.has(id)) deletedWords.delete(id);
  return {
    personal: {
      preferences, libraries: libraries.sort((a, b) => a.id.localeCompare(b.id)), deletedLibraries: [...deletedLibraries].sort(),
      deletedWords: Object.fromEntries(deletedWords),
    },
    conflicts,
  };
}

export function unconfirmedDeletions(local: Deletions, remote: PersonalState): Deletions {
  const confirmedLibraries = new Set(remote.deletedLibraries);
  return {
    deletedLibraries: local.deletedLibraries.filter(id => !confirmedLibraries.has(id)),
    deletedWords: Object.fromEntries(Object.entries(local.deletedWords).flatMap(([id, words]) => {
      if (confirmedLibraries.has(id)) return [];
      const confirmed = new Set(Object.hasOwn(remote.deletedWords, id) ? remote.deletedWords[id] : []);
      const unsynced = words.filter(word => !confirmed.has(word));
      return unsynced.length ? [[id, unsynced]] : [];
    })),
  };
}

export function eventUnion(first: Observation[], second: Observation[]) {
  const events = new Map(first.map(event => [event.id, event]));
  for (const event of second) if (!events.has(event.id)) events.set(event.id, event);
  return [...events.values()].sort((a, b) => a.at - b.at);
}
