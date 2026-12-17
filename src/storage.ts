import { restoreStudySelection, type LocalStudyBatch, type ReviewCollection, type StoredStudySelection, type StudyProgress, type StudySelection } from './shadowing-data';
import { validVocabularyDetails } from './import-words';
import { emptyPersonal, eventUnion, mergePersonal, unconfirmedDeletions, type CloudHead, type Deletions, type SyncCheckpoint } from './sync-model';
import { DEFAULT_PREFERENCES, MODES, type Library, type Observation, type Preferences, type RunState } from './model';
import {
  count, includes, isObject, kinds, positive, sources, strings, text, validConfig, validEvent,
  validLibrary, validPreferences, validWord, wordList,
} from './validation';

export interface Snapshot {
  preferences: Preferences;
  libraries: Library[];
  events: Observation[];
  run: RunState | null;
}

const noDeletions: Deletions = { deletedLibraries: [], deletedWords: {} };
const deletionKey = 'cloudDeletions';
type StudyField = StudyProgress | StoredStudySelection | ReviewCollection[];
type StoredStudyBatch = Omit<LocalStudyBatch, 'audio'> & { audio: ArrayBuffer | Blob };

function completed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('本地保存事务已中断。'));
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export class Storage {
  constructor(private db: IDBDatabase, private account: boolean) {}

  static async open(accountId?: string) {
    const scope = new URL('.', location.href).pathname;
    const name = 'katakana-trainer:' + scope + (accountId ? ':account:' + accountId : '');
    const request = indexedDB.open(name, 2);
    request.onupgradeneeded = (event) => {
      if (event.oldVersion === 0) {
        request.result.createObjectStore('fields');
        request.result.createObjectStore('libraries', { keyPath: 'id' });
        request.result.createObjectStore('events', { keyPath: 'id' });
      }
      request.result.createObjectStore('syncedEvents');
    };
    const db = await result(request);
    db.onversionchange = () => db.close();
    return new Storage(db, !!accountId);
  }

  close() { this.db.close(); }

  read(): Promise<Snapshot> {
    return this.readSnapshot(this.db.transaction(['fields', 'libraries', 'events']));
  }

  private async readSnapshot(tx: IDBTransaction): Promise<Snapshot> {
    const fields = tx.objectStore('fields');
    const [preferences, libraries, events, run] = await Promise.all([
      result<Preferences | undefined>(fields.get('preferences')),
      result<Library[]>(tx.objectStore('libraries').getAll()),
      result<Observation[]>(tx.objectStore('events').getAll()),
      result<RunState | undefined>(fields.get('run')),
    ]);
    return {
      preferences: preferences ?? DEFAULT_PREFERENCES,
      libraries: libraries.sort((a, b) => b.updatedAt - a.updatedAt),
      events: events.sort((a, b) => a.at - b.at),
      run: run ?? null,
    };
  }

  async readShadowing() {
    const fields = this.db.transaction('fields').objectStore('fields');
    const prefix = (name: string) => IDBKeyRange.bound(name, name + '\uffff');
    const [progress, batches, selection, collections] = await Promise.all([
      result<StudyProgress[]>(fields.getAll(prefix('shadowing:progress:'))),
      result<StoredStudyBatch[]>(fields.getAll(prefix('shadowing:batch:'))),
      result<StoredStudySelection | undefined>(fields.get('shadowing:selection')),
      result<ReviewCollection[] | undefined>(fields.get('shadowing:collections')),
    ]);
    const entries = new Map(progress.map(value => [value.key, value]));
    let lastSelection = selection;
    let savedCollections = collections ?? [];
    const pending = this.shadowingPending();
    for (const [key, value] of pending) {
      if (key === 'shadowing:selection') lastSelection = value as StoredStudySelection;
      else if (key === 'shadowing:collections') savedCollections = value as ReviewCollection[];
      else if (key.startsWith('shadowing:progress:')) {
        const entry = value as StudyProgress;
        entries.set(entry.key, entry);
      }
    }
    await Promise.allSettled(pending.map(([key, value]) => this.saveShadowingField(key, value)));
    return {
      progress: [...entries.values()], selection: lastSelection ? restoreStudySelection(lastSelection) : undefined, collections: savedCollections,
      batches: batches.map(batch => ({
        ...batch,
        audio: batch.audio instanceof Blob ? batch.audio : new Blob([batch.audio], { type: 'audio/mpeg' }),
      })),
    };
  }

  saveShadowingProgress(progress: StudyProgress) {
    return this.saveShadowingField('shadowing:progress:' + progress.key, progress);
  }

  saveShadowingSelection(selection: StudySelection) {
    return this.saveShadowingField('shadowing:selection', selection);
  }

  saveShadowingCollections(collections: ReviewCollection[]) {
    return this.saveShadowingField('shadowing:collections', collections);
  }

  async saveShadowingBatches(batches: LocalStudyBatch[]) {
    // Some WebKit storage sessions cannot persist a Blob directly.
    const stored = await Promise.all(batches.map(async batch => ({ ...batch, audio: await batch.audio.arrayBuffer() })));
    const tx = this.db.transaction('fields', 'readwrite');
    const fields = tx.objectStore('fields');
    for (const batch of stored) fields.put(batch, 'shadowing:batch:' + batch.manifest.batchId);
    return completed(tx);
  }

  private get shadowingJournal() { return this.db.name + ':pending-study:'; }

  private shadowingPending(): [string, StudyField][] {
    const pending: [string, StudyField][] = [];
    try {
      for (let index = 0; index < sessionStorage.length; index += 1) {
        const key = sessionStorage.key(index);
        if (!key?.startsWith(this.shadowingJournal)) continue;
        const value = sessionStorage.getItem(key);
        if (value) {
          const { field } = JSON.parse(value) as { field?: StudyField };
          if (field) pending.push([key.slice(this.shadowingJournal.length), field]);
        }
      }
    } catch { /* IndexedDB remains the primary store when session storage is unavailable. */ }
    return pending;
  }

  private async saveShadowingField(key: string, value: StudyField) {
    // Keep the most recent edit through a reload that interrupts an IndexedDB write.
    const pendingKey = this.shadowingJournal + key;
    const serialized = JSON.stringify({ revision: crypto.randomUUID(), field: value });
    try { sessionStorage.setItem(pendingKey, serialized); } catch { /* Continue with IndexedDB. */ }
    const tx = this.db.transaction('fields', 'readwrite');
    tx.objectStore('fields').put(value, key);
    await completed(tx);
    try {
      if (sessionStorage.getItem(pendingKey) === serialized) sessionStorage.removeItem(pendingKey);
    } catch { /* The database already has the value. */ }
  }

  savePreferences(preferences: Preferences) {
    const tx = this.db.transaction('fields', 'readwrite');
    tx.objectStore('fields').put(preferences, 'preferences');
    return completed(tx);
  }

  async saveLibrary(library: Library, removeId?: string) {
    const tx = this.db.transaction(['fields', 'libraries'], 'readwrite');
    const done = completed(tx);
    const libraries = tx.objectStore('libraries');
    if (this.account) {
      const fields = tx.objectStore('fields');
      const [previous, saved] = await Promise.all([
        result<Library | undefined>(libraries.get(library.id)),
        result<Deletions | undefined>(fields.get(deletionKey)),
      ]);
      const deletions = saved ?? structuredClone(noDeletions);
      const words = new Set(library.words);
      const earlier = Object.hasOwn(deletions.deletedWords, library.id) ? deletions.deletedWords[library.id] : [];
      const removed = [...new Set([...earlier, ...(previous?.words ?? [])])].filter(word => !words.has(word));
      if (removed.length) Object.defineProperty(deletions.deletedWords, library.id, {
        value: removed, enumerable: true, configurable: true, writable: true,
      });
      else delete deletions.deletedWords[library.id];
      if (removeId && removeId !== library.id) noteLibraryDeletion(deletions, removeId);
      fields.put(deletions, deletionKey);
    }
    libraries.put(library);
    if (removeId && removeId !== library.id) libraries.delete(removeId);
    await done;
  }

  async removeLibrary(id: string) {
    const tx = this.db.transaction(['fields', 'libraries'], 'readwrite');
    const done = completed(tx);
    if (this.account) {
      const fields = tx.objectStore('fields');
      const deletions = await result<Deletions | undefined>(fields.get(deletionKey)) ?? structuredClone(noDeletions);
      noteLibraryDeletion(deletions, id);
      fields.put(deletions, deletionKey);
    }
    tx.objectStore('libraries').delete(id);
    await done;
  }

  commit(run: RunState | null | undefined, events: Observation[] = []) {
    const tx = this.db.transaction(['fields', 'events'], 'readwrite');
    const store = tx.objectStore('events');
    for (const event of events) store.put(event);
    if (run) tx.objectStore('fields').put(run, 'run');
    else if (run === null) tx.objectStore('fields').delete('run');
    return completed(tx);
  }

  async readForSync() {
    const tx = this.db.transaction(['fields', 'libraries', 'events', 'syncedEvents']);
    const fields = tx.objectStore('fields');
    const [snapshot, checkpoint, batches, ack, deletions] = await Promise.all([
      this.readSnapshot(tx), result<SyncCheckpoint | undefined>(fields.get('cloudCheckpoint')),
      result<string[] | undefined>(fields.get('cloudImports')),
      result(tx.objectStore('syncedEvents').getAllKeys()),
      result<Deletions | undefined>(fields.get(deletionKey)),
    ]);
    return { snapshot, checkpoint, batches: new Set(batches), acknowledged: new Set(ack), deletions: deletions ?? noDeletions };
  }

  async importCloudEvents(events: Observation[], batchIds: string[]) {
    const tx = this.db.transaction(['fields', 'events', 'syncedEvents'], 'readwrite');
    const done = completed(tx);
    const fields = tx.objectStore('fields');
    const eventsStore = tx.objectStore('events');
    const synced = tx.objectStore('syncedEvents');
    const [imports, existing] = await Promise.all([
      result<string[] | undefined>(fields.get('cloudImports')),
      Promise.all(events.map(event => result(eventsStore.getKey(event.id)))),
    ]);
    events.forEach((event, index) => {
      if (existing[index] === undefined) eventsStore.put(event);
      synced.put(1, event.id);
    });
    fields.put([...new Set([...(imports ?? []), ...batchIds])], 'cloudImports');
    await done;
  }

  async applyCloud(captured: Snapshot, cloud: CloudHead, conflictBackup?: SyncCheckpoint['conflictBackup']) {
    const tx = this.db.transaction(['fields', 'libraries'], 'readwrite');
    const done = completed(tx);
    const fields = tx.objectStore('fields');
    const libraries = tx.objectStore('libraries');
    const [preferences, list, checkpoint, deletions] = await Promise.all([
      result<Preferences | undefined>(fields.get('preferences')), result<Library[]>(libraries.getAll()),
      result<SyncCheckpoint | undefined>(fields.get('cloudCheckpoint')),
      result<Deletions | undefined>(fields.get(deletionKey)),
    ]);
    if (checkpoint && checkpoint.head.revision > cloud.revision) { await done; return; }
    const original = { ...emptyPersonal(), preferences: captured.preferences, libraries: captured.libraries };
    const latest = { preferences: preferences ?? DEFAULT_PREFERENCES, libraries: list };
    const merge = mergePersonal(original, { ...latest, ...deletions }, cloud.personal, true);
    fields.put(merge.personal.preferences, 'preferences');
    libraries.clear();
    for (const library of merge.personal.libraries) libraries.put(library);
    if (deletions) fields.put(unconfirmedDeletions(deletions, cloud.personal), deletionKey);
    fields.put({
      head: cloud, syncedAt: Date.now(),
      conflictBackup: conflictBackup ?? (merge.conflicts ? latest : checkpoint?.conflictBackup),
    } satisfies SyncCheckpoint, 'cloudCheckpoint');
    await done;
  }

  async absorbGuest(guest: Snapshot) {
    const tx = this.db.transaction(['fields', 'libraries', 'events'], 'readwrite');
    const done = completed(tx);
    const current = await this.readSnapshot(tx);
    const base = emptyPersonal();
    const local = mergePersonal(base, guest, { ...base, preferences: current.preferences, libraries: current.libraries });
    tx.objectStore('fields').put(local.personal.preferences, 'preferences');
    for (const library of local.personal.libraries) tx.objectStore('libraries').put(library);
    for (const event of eventUnion(current.events, guest.events)) tx.objectStore('events').put(event);
    await done;
  }

  clearAccount() {
    try {
      for (const [key] of this.shadowingPending()) sessionStorage.removeItem(this.shadowingJournal + key);
    } catch { /* The browser may prevent access to session storage. */ }
    const tx = this.db.transaction(['fields', 'libraries', 'events', 'syncedEvents'], 'readwrite');
    for (const store of tx.objectStoreNames) tx.objectStore(store).clear();
    return completed(tx);
  }

  async replace(snapshot: Snapshot) {
    const tx = this.db.transaction(['fields', 'libraries', 'events', 'syncedEvents'], 'readwrite');
    const done = completed(tx);
    const fields = tx.objectStore('fields');
    const libraries = tx.objectStore('libraries');
    const events = tx.objectStore('events');
    if (this.account) {
      const [deletions, previousIds] = await Promise.all([
        result<Deletions | undefined>(fields.get(deletionKey)),
        result<IDBValidKey[]>(libraries.getAllKeys()),
      ]);
      const pending = deletions ?? structuredClone(noDeletions);
      const retained = new Set(snapshot.libraries.map(library => library.id));
      for (const id of [...previousIds.map(String), ...Object.keys(pending.deletedWords)]) {
        if (!retained.has(id)) noteLibraryDeletion(pending, id);
      }
      fields.put(pending, deletionKey);
    }
    fields.delete('run');
    fields.delete('cloudImports');
    tx.objectStore('syncedEvents').clear();
    libraries.clear();
    events.clear();
    fields.put(snapshot.preferences, 'preferences');
    if (snapshot.run) fields.put(snapshot.run, 'run');
    for (const library of snapshot.libraries) libraries.put(library);
    for (const event of snapshot.events) events.put(event);
    await done;
  }
}

function noteLibraryDeletion(deletions: Deletions, id: string) {
  if (!deletions.deletedLibraries.includes(id)) deletions.deletedLibraries.push(id);
  delete deletions.deletedWords[id];
}

function validRun(value: unknown): value is RunState | null {
  if (value === null) return true;
  if (!isObject(value) || !text(value.id) || !includes(MODES, value.mode) || !validConfig(value.config) ||
    (value.specialized !== undefined && typeof value.specialized !== 'boolean') ||
    (value.targetWords !== undefined && !wordList(value.targetWords)) ||
    (value.tempLibraryId !== undefined && !text(value.tempLibraryId)) ||
    (value.tempWords !== undefined && !wordList(value.tempWords)) ||
    !validVocabularyDetails(value.tempDetails, value.tempWords) ||
    !positive(value.elapsedMs) || !positive(value.stepMs) || !count(value.phaseIndex) ||
    !count(value.generated) ||
    !count(value.sequenceStart) || !count(value.cursor) || value.cursor < value.sequenceStart ||
    !(value.shownThrough === -1 || count(value.shownThrough)) || !Array.isArray(value.cards) ||
    value.cards.length > 120 || value.cursor - value.sequenceStart >= Math.max(1, value.cards.length) ||
    !strings(value.sourceBlock, 4) || value.sourceBlock.some((source) => !includes(['public', 'custom'], source)))
    return false;
  const validCards = value.cards.every((card: unknown) => isObject(card) &&
    validWord(card.item) && text(card.cue) && includes(kinds, card.kind) && includes(sources, card.source) &&
    (card.familiar === undefined || typeof card.familiar === 'boolean') &&
    (card.flashResult === undefined || includes(['recognized', 'timeout'], card.flashResult)) &&
    (card.options === undefined
      ? card.correct === undefined && card.wrongChoice === undefined
      : strings(card.options, 4) && card.options.length >= 2 && text(card.correct) && card.options.includes(card.correct) &&
        (card.wrongChoice === undefined ||
          (text(card.wrongChoice) && card.options.includes(card.wrongChoice) && card.wrongChoice !== card.correct))));
  const t = value.totals;
  return validCards && isObject(t) && count(t.shown) && count(t.answered) && count(t.correct) &&
    (t.flashRecognized === undefined || count(t.flashRecognized)) &&
    (t.flashTimeouts === undefined || count(t.flashTimeouts)) &&
    t.correct <= t.answered && count(t.marked) && Array.isArray(t.correctMs) &&
    t.correctMs.length === t.correct && t.correctMs.every(positive);
}

export const BACKUP_LIMIT = 100 * 1024 * 1024;

export function makeBackup(snapshot: Snapshot) {
  return { format: 'katakana-trainer', version: 2, exportedAt: new Date().toISOString(), ...snapshot };
}

export function readBackup(raw: string): Snapshot {
  if (raw.length > BACKUP_LIMIT) throw new Error('备份文件超过 100 MB。');
  let data: unknown;
  try {
    data = JSON.parse(raw.replace(/^\uFEFF/u, ''));
  } catch {
    throw new Error('备份文件的 JSON 格式不正确。');
  }
  if (!isObject(data) || data.format !== 'katakana-trainer' || !includes([1, 2], data.version) ||
      !validPreferences(data.preferences) || !Array.isArray(data.libraries) || !data.libraries.every(validLibrary) ||
      !Array.isArray(data.events) || !data.events.every(validEvent) || !validRun(data.run) ||
      new Set(data.libraries.map((library) => library.id)).size !== data.libraries.length ||
      new Set(data.events.map((event) => event.id)).size !== data.events.length)
    throw new Error('备份内容不完整或版本不受支持，当前数据仍可继续使用。');
  return {
    preferences: data.preferences,
    libraries: data.libraries,
    events: data.events.sort((a, b) => a.at - b.at),
    run: data.run,
  };
}

export function downloadJson(filename: string, data: unknown, indent = 2) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, indent)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
