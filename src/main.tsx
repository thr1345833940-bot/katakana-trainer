import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { Home } from './Home';
import { Shell, type Route } from './Shell';
import { Setup } from './Setup';
import { Training } from './TrainingView';
import { Libraries } from './Libraries';
import { Statistics } from './Statistics';
import { Settings, type InstallPrompt } from './Settings';
import { AccountPanel } from './AccountPanel';
import { SessionResult } from './SessionResult';
import { collectDetails, exportVocabulary, FILE_LIMIT, mergeVocabulary, validVocabularyDetails } from './import-words';
import {
  addPublicCategory, applyLexiconSupplement, applyPublicCategoryDetails,
  type LexiconSupplement, type PublicCategoryDetails,
} from './lexicon';
import { DEFAULT_PREFERENCES, defaultConfig, deviceType, localDay, type Config, type Lexicon, type Library,
  type Mode, type Observation, type RunState, type SpeechSetting, type Vocabulary } from './model';
import { downloadJson, makeBackup, Storage, type Snapshot } from './storage';
import { sameData, type CloudSession } from './sync-model';
import { Knowledge, makePools, newRun, setupProblem, type Pools } from './training';
import { SmartVocabulary } from './smart-vocabulary';
import { primeSpeech } from './speech';
import { Button, Message } from './ui';
import { deviceSession, saveDeviceSession, useCloudSync, watchDeviceSession } from './use-cloud';
import './styles.css';

const Shadowing = lazy(() => import('./Shadowing'));

interface StartOptions {
  temp?: Vocabulary;
  resume?: RunState;
  tempLibraryId?: string;
  specialized?: boolean;
  targetWords?: string[];
  from?: Route;
}

type Scene =
  | { screen: Route }
  | { screen: 'setup'; mode: Mode; context?: StartOptions & { config: Config } }
  | { screen: 'training'; run: RunState; pools: Pools; resumed: boolean; customDetails?: Vocabulary['details'] }
  | { screen: 'result'; run: RunState };

interface Loaded {
  lexicon: Lexicon;
  storage: Storage;
  snapshot: Snapshot;
  session: CloudSession | null;
  openedFromSettings?: boolean;
}

function temporaryVocabulary(run: RunState): Vocabulary | undefined {
  return run.tempWords ? { words: run.tempWords, details: run.tempDetails } : undefined;
}

function extractedLibrary(id: string, vocabulary: Vocabulary): Library {
  return { id, name: '训练导入 ' + localDay(), updatedAt: Date.now(), ...vocabulary };
}

function clientAsset(name: string) {
  return new URL(name, new URL(import.meta.env.BASE_URL, document.baseURI)).href;
}

async function bootstrap(): Promise<Loaded> {
  const session = deviceSession();
  const [lexicon, supplement, itWords, itDetails, storage] = await Promise.all([
    fetch(clientAsset('lexicon.json')).then(async (response) => {
      if (!response.ok) throw new Error('公共词库加载失败。首次打开时需要联网。');
      const data: Lexicon = await response.json();
      if (!Array.isArray(data.words) || !data.words.length || !Array.isArray(data.excluded))
        throw new Error('公共词库数据不可用。');
      return data;
    }),
    fetch(clientAsset('lexicon-zh.json'))
      .then(async (response): Promise<LexiconSupplement | undefined> => response.ok ? response.json() : undefined)
      .catch(() => undefined),
    fetch(clientAsset('lexicon-it.json'))
      .then(async (response): Promise<unknown> => response.ok ? response.json() : undefined)
      .catch(() => undefined),
    fetch(clientAsset('lexicon-it-details.json'))
      .then(async (response): Promise<PublicCategoryDetails | undefined> => response.ok ? response.json() : undefined)
      .catch(() => undefined),
    Storage.open(session?.accountId),
  ]);
  applyLexiconSupplement(lexicon, supplement);
  addPublicCategory(lexicon, 'IT技术', itWords);
  applyPublicCategoryDetails(lexicon, 'IT技术', itDetails);
  return { lexicon, storage, snapshot: await storage.read(), session };
}

function Root() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [offlineReady, setOfflineReady] = useState(false);
  const [install, setInstall] = useState<InstallPrompt | null>(null);

  function load() {
    setError('');
    void bootstrap().then(setLoaded).catch((err: unknown) =>
      setError(err instanceof Error ? err.message : '无法读取词库或本地数据。'));
  }

  useEffect(() => {
    function offer(event: Event) {
      event.preventDefault();
      setInstall(event as InstallPrompt);
    }
    function installed() { setInstall(null); }
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', installed);
    if (import.meta.env.PROD && 'serviceWorker' in navigator) {
      void navigator.serviceWorker.register(clientAsset('sw.js'))
        .then(() => navigator.serviceWorker.ready)
        .then(() => setOfflineReady(true))
        .catch(() => setOfflineReady(false));
    }
    load();
    return () => {
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', installed);
    };
  }, []);

  useEffect(() => watchDeviceSession(next => {
    if (!loaded) return;
    if (loaded.session?.accountId !== next?.accountId) window.location.reload();
    else setLoaded({ ...loaded, session: next });
  }), [loaded]);

  if (!loaded) return <main className="boot">
    <img src="./icon-192.png" width={54} height={54} alt="" />
    <h1>Katakana Trainer</h1>
    {error ? <><Message error>{error}</Message><Button onClick={load}>重试</Button></>
      : <p role="status"><LoaderCircle size={16} /> 正在读取词库和训练记录</p>}
  </main>;
  async function switchWorkspace(session: CloudSession | null, mergeGuest = false, clear = false) {
    const previous = loaded!;
    if (previous.session && session && previous.session.accountId !== session.accountId)
      throw new Error('请先退出当前账户，再登录其他账户。');
    if (previous.session?.accountId === session?.accountId) {
      saveDeviceSession(session);
      setLoaded({ ...previous, session });
      return;
    }
    const storage = await Storage.open(session?.accountId);
    try {
      if (session && mergeGuest) {
        const guest = await previous.storage.read();
        const temporary = guest.run && temporaryVocabulary(guest.run);
        if (temporary && guest.run && !guest.libraries.some(library => library.id === guest.run?.id))
          guest.libraries.push(extractedLibrary(guest.run.id, temporary));
        await storage.absorbGuest(guest);
      }
      const snapshot = await storage.read();
      if (clear) await previous.storage.clearAccount();
      saveDeviceSession(session);
      setLoaded({ lexicon: previous.lexicon, storage, snapshot, session, openedFromSettings: true });
      previous.storage.close();
    } catch (error) {
      storage.close();
      throw error;
    }
  }

  return <App key={loaded.session?.accountId ?? 'guest'} {...loaded} offlineReady={offlineReady} install={install}
    switchWorkspace={switchWorkspace} onInstall={async () => {
    if (!install) return;
    await install.prompt();
    await install.userChoice;
    setInstall(null);
  }} />;
}

function App({ lexicon, storage, snapshot, session, openedFromSettings, offlineReady, install, onInstall, switchWorkspace }:
  Loaded & { offlineReady: boolean; install: InstallPrompt | null; onInstall: () => Promise<void>;
    switchWorkspace: (session: CloudSession | null, mergeGuest?: boolean, clear?: boolean) => Promise<void> }) {
  const [scene, setScene] = useState<Scene>({
    screen: openedFromSettings ? 'settings' : location.hash === '#shadowing' ? 'shadowing' : 'home',
  });
  const [preferences, setPreferences] = useState(snapshot.preferences);
  const prefs = useRef(snapshot.preferences);
  const [libraries, setLibraries] = useState(snapshot.libraries);
  const events = useRef(snapshot.events);
  const [knowledge, setKnowledge] = useState(() => new Knowledge(snapshot.events));
  const [eventRevision, setEventRevision] = useState(0);
  const smart = useMemo(() => new SmartVocabulary(events.current, lexicon, libraries),
    [lexicon, libraries, knowledge, eventRevision, scene.screen]);
  const checkpoint = useRef(snapshot.run);
  const unsaved = useRef(new Map<string, Observation>());
  const lastWrite = useRef(Promise.resolve());
  const releaseRun = useRef<(() => void) | null>(null);
  const starting = useRef(false);
  const writes = useRef(0);
  const [persistenceError, setPersistenceError] = useState('');
  const [routeError, setRouteError] = useState('');
  const [offline, setOffline] = useState(!navigator.onLine);
  const [osDark, setOsDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = preferences.theme === 'dark' || (preferences.theme === 'system' && osDark);
  const stableScreen = scene.screen !== 'training' && scene.screen !== 'setup';
  const sync = useCloudSync(session, storage, stableScreen && !persistenceError, () =>
    !starting.current && !writes.current && !unsaved.current.size, applySnapshot, next => {
      void switchWorkspace(next).catch(() => setPersistenceError('无法更新本机登录状态。'));
    }, openedFromSettings);

  function applySnapshot(data: Snapshot) {
    prefs.current = data.preferences;
    setPreferences(data.preferences);
    setLibraries(data.libraries);
    if (!sameData(events.current, data.events)) {
      events.current = data.events;
      setKnowledge(new Knowledge(data.events));
    }
    checkpoint.current = data.run;
  }

  useEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)');
    const appearance = () => setOsDark(media.matches);
    const connection = () => setOffline(!navigator.onLine);
    media.addEventListener('change', appearance);
    window.addEventListener('online', connection);
    window.addEventListener('offline', connection);
    return () => {
      media.removeEventListener('change', appearance);
      window.removeEventListener('online', connection);
      window.removeEventListener('offline', connection);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101813' : '#f6f7f1');
  }, [dark]);
  useEffect(() => { window.scrollTo(0, 0); }, [scene.screen]);

  function persist(run: RunState | null | undefined, items: Observation[]) {
    if (run !== undefined) checkpoint.current = run;
    for (const event of items) {
      unsaved.current.set(event.id, event);
      events.current.push(event);
      knowledge.add(event);
    }
    if (items.length && scene.screen !== 'training') setEventRevision(revision => revision + 1);
    const batch = [...unsaved.current.values()];
    lastWrite.current = storage.commit(run, batch).then(() => {
      for (const event of batch) unsaved.current.delete(event.id);
      setPersistenceError('');
      if (batch.length) sync.changed();
    }).catch(() => setPersistenceError('浏览器本地保存遇到问题。可到设置导出当前数据。'));
  }

  function unmark(words: string[]) {
    const at = Date.now();
    const runId = crypto.randomUUID();
    const device = deviceType();
    const changes = words.flatMap((word): Observation[] => {
      const mark = knowledge.markFor(word);
      if (!mark || mark.marked === false) return [];
      return [{ ...mark, id: crypto.randomUUID(), runId, at, day: localDay(at), device,
        marked: false, markRevision: (mark.markRevision ?? 0) + 1 }];
    });
    if (changes.length) persist(undefined, changes);
  }

  async function lockTraining() {
    if (!navigator.locks) return () => undefined;
    return new Promise<(() => void) | null>((resolve) => {
      void navigator.locks.request('katakana-trainer-active:' + new URL('.', location.href).pathname,
        { ifAvailable: true }, (lock) => {
          if (!lock) { resolve(null); return; }
          return new Promise<void>((release) => resolve(release));
        }).catch(() => resolve(null));
    });
  }

  function releaseAfterSave() {
    const release = releaseRun.current;
    releaseRun.current = null;
    void lastWrite.current.then(() => release?.());
  }

  function setPrefs(next: typeof preferences) {
    prefs.current = next;
    setPreferences(next);
    void writePersonal(() => storage.savePreferences(next)).catch(() => setPersistenceError('无法保存设置。'));
  }

  async function writePersonal(action: () => Promise<void>) {
    writes.current += 1;
    try { await action(); }
    finally { writes.current -= 1; }
    sync.changed();
  }

  function remember(mode: Mode, config: Config, temporary: boolean) {
    if (temporary) return;
    const { focusCharacters, ...defaults } = config;
    setPrefs({
      ...prefs.current, lastMode: mode,
      configs: { ...prefs.current.configs, [mode]: defaults },
    });
  }

  function changeSpeech(setting: SpeechSetting, enabled: boolean) {
    setPrefs({ ...prefs.current, [setting]: enabled });
  }

  const configFor = (mode: Mode) => preferences.configs[mode] ?? defaultConfig(mode);
  async function start(mode: Mode, config: Config, options: StartOptions = {}) {
    if (starting.current) return;
    primeSpeech();
    const { temp, resume, tempLibraryId } = options;
    const specialized = options.specialized ?? resume?.specialized;
    const targetWords = options.targetWords ?? resume?.targetWords;
    const pools = makePools(config, lexicon, libraries, temp?.words ?? targetWords, smart.words(config));
    const problem = setupProblem(mode, config, pools);
    if (problem) {
      setScene({ screen: 'setup', mode, context: { ...options, config, targetWords, specialized } });
      setRouteError(resume ? '上次训练的词库当前不可用，请重新选择词库。' : '');
      return;
    }
    starting.current = true;
    try {
      const lock = await lockTraining();
      if (!lock) {
        setRouteError('另一个标签页正在训练。回到该标签页的训练台后再试。');
        return;
      }
      releaseRun.current = lock;
      const run = resume ?? { ...newRun(mode, config, temp?.words, temp?.details), specialized, targetWords };
      if (session && temp && !run.tempLibraryId) {
        run.tempLibraryId = tempLibraryId ?? run.id;
        if (!tempLibraryId) await saveLibrary(extractedLibrary(run.tempLibraryId, temp));
      }
      if (!resume) {
        remember(mode, config, !!temp || !!specialized);
        persist(run, []);
      }
      setRouteError('');
      const customDetails = temp ? temp.details : targetWords || config.smartSources?.length ? smart.customDetails :
        collectDetails(libraries.filter((library) => config.libraryIds.includes(library.id)));
      setScene({ screen: 'training', run, pools, resumed: !!resume, customDetails });
    } catch (err) {
      releaseAfterSave();
      setRouteError((err as Error).message);
    } finally {
      starting.current = false;
    }
  }

  function quick() {
    const run = checkpoint.current;
    if (run) void start(run.mode, run.config, { temp: temporaryVocabulary(run), resume: run });
    else void start(preferences.lastMode, configFor(preferences.lastMode));
  }

  function move(page: Route) {
    setRouteError('');
    const url = new URL(location.href);
    if (page === 'shadowing') url.hash = 'shadowing';
    else if (url.hash === '#shadowing') url.hash = '';
    if (url.href !== location.href) history.replaceState(history.state, '', url);
    setScene({ screen: page });
  }

  function setup(mode: Mode) {
    setRouteError('');
    setScene({ screen: 'setup', mode });
  }

  function specialize(from: 'stats' | 'libraries', mode: Mode, preset: Partial<Config>, targetWords?: string[]) {
    const config = { ...configFor(mode), ratio: targetWords?.length ? 100 as const : 0 as const, libraryIds: [], smartSources: undefined,
      publicCategory: undefined, untrainedScope: undefined, wordMix: 'real' as const, ...preset };
    setRouteError('');
    setScene({ screen: 'setup', mode, context: { config, specialized: true, targetWords, from } });
  }

  async function saveLibrary(library: Library, removeId?: string) {
    if (!validVocabularyDetails(library.details, library.words))
      throw new Error('每词最多 12 条释义、8 条词源。请分开保存。');
    if (new Blob([JSON.stringify(exportVocabulary(library.name, library))]).size > FILE_LIMIT)
      throw new Error('词库文件超过 8 MB，请分开保存。');
    await writePersonal(async () => {
      await storage.saveLibrary(library, removeId);
      setLibraries((list) => [library, ...list.filter(item => item.id !== library.id && item.id !== removeId)]);
    });
  }

  async function removeLibrary(id: string) {
    await writePersonal(async () => {
      await storage.removeLibrary(id);
      setLibraries((list) => list.filter((item) => item.id !== id));
    });
  }

  async function exportData() {
    await lastWrite.current;
    const data = await storage.read();
    const combined = new Map(data.events.map(event => [event.id, event]));
    for (const event of unsaved.current.values()) combined.set(event.id, event);
    downloadJson('katakana-trainer-' + localDay() + '.json', makeBackup({
      ...data, events: [...combined.values()], preferences: prefs.current,
      run: persistenceError ? checkpoint.current : data.run,
    }));
  }

  if (scene.screen === 'training') {
    const { run, resumed, pools, customDetails } = scene;
    return <Training key={run.id} seed={run} resumed={resumed} pools={pools} knowledge={knowledge} lexicon={lexicon}
      customDetails={customDetails} preferences={preferences} onSpeech={changeSpeech}
      persistenceError={persistenceError} onCommit={persist}
      onExit={() => { releaseAfterSave(); move('home'); }}
      onFinish={(finished) => { releaseAfterSave(); setScene({ screen: 'result', run: finished }); }}
      onDisplaySettings={(config) => remember(run.mode, config, !!run.tempWords || !!run.specialized)} />;
  }

  const page = scene.screen === 'setup' || scene.screen === 'result' ? 'home' : scene.screen;
  return <Shell page={page} dark={dark} offline={offline} onMove={move}
    onTheme={() => setPrefs({ ...prefs.current, theme: dark ? 'light' : 'dark' })}>
    {(persistenceError || routeError) && <Message error>{routeError || persistenceError}</Message>}
    {scene.screen === 'home' && <Home last={preferences.lastMode} config={configFor(preferences.lastMode)}
      resume={checkpoint.current} onQuick={quick} onCombined={() => void start('mixed', configFor('mixed'))} onSetup={setup} />}
    {scene.screen === 'setup' && <Setup key={scene.mode} mode={scene.mode} lexicon={lexicon}
      libraries={libraries} tempWords={scene.context?.temp?.words ?? scene.context?.targetWords}
      smart={smart} specialized={scene.context?.specialized} preferences={preferences} onSpeech={changeSpeech}
      initial={scene.context?.config ?? configFor(scene.mode)}
      onBack={() => move(scene.context?.from ?? (scene.context?.temp ? 'libraries' : 'home'))} onLibraries={() => move('libraries')}
      onStart={(config) => void start(scene.mode, config, { ...scene.context, resume: undefined })} />}
    {scene.screen === 'libraries' && <Libraries libraries={libraries} lexicon={lexicon} onSave={saveLibrary}
      smart={smart} onUnmark={unmark}
      onPractice={(mode, source, scope) => specialize('libraries', mode, {
        ratio: 100, smartSources: [source], untrainedScope: scope, minLength: 1, maxLength: 40,
      })}
      onDelete={removeLibrary} onTemp={(vocabulary) => void start('flash', {
        ...configFor('flash'), minutes: 5, ratio: 100, publicCategory: undefined, libraryIds: [], minLength: 1, maxLength: 40,
      }, { temp: vocabulary, from: 'libraries' })} />}
    {scene.screen === 'shadowing' && <Suspense fallback={<Message>正在打开跟读听写…</Message>}>
      <Shadowing storage={storage} />
    </Suspense>}
    {scene.screen === 'stats' && <Statistics events={events.current} libraries={libraries}
      onSpecialize={(mode, preset, targetWords) => specialize('stats', mode, preset, targetWords)} />}
    {scene.screen === 'settings' && <Settings theme={preferences.theme} offlineReady={offlineReady} install={install}
      lexicon={lexicon} onTheme={(theme) => setPrefs({ ...prefs.current, theme })} onInstall={onInstall}
      onExport={exportData} hasAccount={!!session}
      account={<AccountPanel session={session} sync={sync} onExport={exportData}
        hasGuestData={async () => {
          const current = await storage.read();
          return !!(current.libraries.length || current.events.length || current.run ||
            !sameData(current.preferences, DEFAULT_PREFERENCES));
        }}
        connect={(next, merge) => switchWorkspace(next, merge)}
        disconnect={async clear => {
          sync.cancel();
          await lastWrite.current;
          await switchWorkspace(null, false, clear);
        }} exportConflict={() => {
          if (sync.conflictBackup) downloadJson('katakana-conflict-' + localDay() + '.json', makeBackup({
            ...sync.conflictBackup, events: events.current, run: checkpoint.current,
          }));
        }} />}
      onRestore={async (restored) => {
        const release = await lockTraining();
        if (!release) throw new Error('请先结束其他标签页的训练。');
        try {
          await lastWrite.current;
          await writePersonal(async () => {
            await storage.replace(restored);
            unsaved.current.clear();
            applySnapshot(restored);
            setPersistenceError('');
          });
        } finally {
          release();
        }
      }} />}
    {scene.screen === 'result' && <SessionResult run={scene.run} libraries={libraries} onHome={() => move('home')}
      onRepeat={() => void start(scene.run.mode, scene.run.config, { temp: temporaryVocabulary(scene.run), tempLibraryId: scene.run.tempLibraryId,
        specialized: scene.run.specialized, targetWords: scene.run.targetWords })}
      onDiscardTemp={async () => {
        if (scene.run.tempLibraryId) await removeLibrary(scene.run.tempLibraryId);
      }}
      onSaveTemp={async (name, target) => {
        const library = libraries.find((item) => item.id === target);
        if (target && !library) throw new Error('未找到目标词库。');
        const vocabulary = temporaryVocabulary(scene.run);
        if (!vocabulary) return;
        await saveLibrary(library ? { ...library, updatedAt: Date.now(), ...mergeVocabulary(library, vocabulary) }
          : { id: scene.run.tempLibraryId ?? crypto.randomUUID(), name, ...vocabulary, updatedAt: Date.now() },
        target ? scene.run.tempLibraryId : undefined);
      }} />}
  </Shell>;
}

const container = document.getElementById('root');
if (!container) throw new Error('Application root missing');
createRoot(container).render(<Root />);
