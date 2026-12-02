import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowLeft, LoaderCircle } from 'lucide-react';
import { Home } from './Home';
import { Shell, type Route } from './Shell';
import { Setup } from './Setup';
import { Training } from './Training';
import { Libraries } from './Libraries';
import { Statistics } from './Statistics';
import { Settings, type InstallPrompt } from './Settings';
import { SessionResult } from './SessionResult';
import { collectDetails, exportVocabulary, FILE_LIMIT, mergeVocabulary, validVocabularyDetails } from './import-words';
import {
  addPublicCategory, applyLexiconSupplement, applyPublicCategoryDetails,
  type LexiconSupplement, type PublicCategoryDetails,
} from './lexicon';
import { defaultConfig, localDay, type Config, type Lexicon, type Library, type Mode, type Observation, type RunState, type Vocabulary } from './model';
import { downloadJson, makeBackup, Storage, type Snapshot } from './storage';
import { Knowledge, makePools, newRun, setupProblem, type Pools } from './training';
import { Button, Message } from './ui';
import './styles.css';

type Scene =
  | { screen: Route }
  | { screen: 'setup'; mode: Mode; context?: { temp: Vocabulary; config: Config } }
  | { screen: 'training'; run: RunState; pools: Pools; resumed: boolean; customDetails?: Vocabulary['details'] }
  | { screen: 'result'; run: RunState };

interface Loaded {
  lexicon: Lexicon;
  storage: Storage;
  snapshot: Snapshot;
}

function temporaryVocabulary(run: RunState): Vocabulary | undefined {
  return run.tempWords ? { words: run.tempWords, details: run.tempDetails } : undefined;
}

function clientAsset(name: string) {
  return new URL(name, new URL(import.meta.env.BASE_URL, document.baseURI)).href;
}

async function bootstrap(): Promise<Loaded> {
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
    Storage.open(),
  ]);
  applyLexiconSupplement(lexicon, supplement);
  addPublicCategory(lexicon, 'IT技术', itWords);
  applyPublicCategoryDetails(lexicon, 'IT技术', itDetails);
  return { lexicon, storage, snapshot: await storage.read() };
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

  if (!loaded) return <main className="boot">
    <img src="./icon-192.png" width={54} height={54} alt="" />
    <h1>Katakana Trainer</h1>
    {error ? <><Message error>{error}</Message><Button onClick={load}>重试</Button></>
      : <p role="status"><LoaderCircle size={16} /> 正在读取词库和训练记录</p>}
  </main>;
  return <App {...loaded} offlineReady={offlineReady} install={install} onInstall={async () => {
    if (!install) return;
    await install.prompt();
    await install.userChoice;
    setInstall(null);
  }} />;
}

function App({ lexicon, storage, snapshot, offlineReady, install, onInstall }:
  Loaded & { offlineReady: boolean; install: InstallPrompt | null; onInstall: () => Promise<void> }) {
  const [scene, setScene] = useState<Scene>({ screen: 'home' });
  const [preferences, setPreferences] = useState(snapshot.preferences);
  const prefs = useRef(snapshot.preferences);
  const [libraries, setLibraries] = useState(snapshot.libraries);
  const events = useRef(snapshot.events);
  const [knowledge, setKnowledge] = useState(() => new Knowledge(snapshot.events));
  const checkpoint = useRef(snapshot.run);
  const unsaved = useRef(new Map<string, Observation>());
  const lastWrite = useRef(Promise.resolve());
  const releaseRun = useRef<(() => void) | null>(null);
  const starting = useRef(false);
  const [persistenceError, setPersistenceError] = useState('');
  const [routeError, setRouteError] = useState('');
  const [offline, setOffline] = useState(!navigator.onLine);
  const [osDark, setOsDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  const dark = preferences.theme === 'dark' || (preferences.theme === 'system' && osDark);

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

  function persist(run: RunState | null, items: Observation[]) {
    checkpoint.current = run;
    for (const event of items) {
      unsaved.current.set(event.id, event);
      events.current.push(event);
      knowledge.add(event);
    }
    const batch = [...unsaved.current.values()];
    lastWrite.current = storage.commit(run, batch).then(() => {
      for (const event of batch) unsaved.current.delete(event.id);
      setPersistenceError('');
    }).catch(() => setPersistenceError('浏览器本地保存遇到问题。可到设置导出当前数据。'));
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
    void storage.savePreferences(next).catch(() => setPersistenceError('无法保存设置。'));
  }

  function remember(mode: Mode, config: Config, temporary: boolean) {
    setPrefs({
      ...prefs.current, lastMode: temporary ? prefs.current.lastMode : mode,
      configs: temporary ? prefs.current.configs : { ...prefs.current.configs, [mode]: config },
    });
  }

  const configFor = (mode: Mode) => preferences.configs[mode] ?? defaultConfig(mode);
  async function start(mode: Mode, config: Config, temp?: Vocabulary, resume?: RunState) {
    if (starting.current) return;
    const pools = makePools(config, lexicon, libraries, temp?.words);
    const problem = setupProblem(mode, config, pools);
    if (problem) {
      setScene({ screen: 'setup', mode, context: temp ? { temp, config } : undefined });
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
      const run = resume ?? newRun(mode, config, temp?.words, temp?.details);
      if (!resume) {
        remember(mode, config, !!temp);
        persist(run, []);
      }
      setRouteError('');
      const customDetails = temp ? temp.details :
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
    if (run) void start(run.mode, run.config, temporaryVocabulary(run), run);
    else void start(preferences.lastMode, configFor(preferences.lastMode));
  }

  function move(page: Route) {
    setRouteError('');
    setScene({ screen: page });
  }

  function setup(mode: Mode) {
    setRouteError('');
    setScene({ screen: 'setup', mode });
  }

  async function saveLibrary(library: Library) {
    if (!validVocabularyDetails(library.details, library.words))
      throw new Error('每词最多 12 条释义、8 条词源。请分开保存。');
    if (new Blob([JSON.stringify(exportVocabulary(library.name, library))]).size > FILE_LIMIT)
      throw new Error('词库文件超过 8 MB，请分开保存。');
    await storage.saveLibrary(library);
    setLibraries((list) => [library, ...list.filter((item) => item.id !== library.id)]);
  }

  async function removeLibrary(id: string) {
    await storage.removeLibrary(id);
    setLibraries((list) => list.filter((item) => item.id !== id));
  }

  if (scene.screen === 'training') {
    const { run, resumed, pools, customDetails } = scene;
    return <Training key={run.id} seed={run} resumed={resumed} pools={pools} knowledge={knowledge} lexicon={lexicon}
      customDetails={customDetails}
      persistenceError={persistenceError} onCommit={persist}
      onExit={() => { releaseAfterSave(); move('home'); }}
      onFinish={(finished) => { releaseAfterSave(); setScene({ screen: 'result', run: finished }); }}
      onDisplaySettings={(config) => { if (!run.tempWords) remember(run.mode, config, false); }} />;
  }

  const page = scene.screen === 'setup' || scene.screen === 'result' ? 'home' : scene.screen;
  return <Shell page={page} dark={dark} offline={offline} onMove={move}
    onTheme={() => setPrefs({ ...prefs.current, theme: dark ? 'light' : 'dark' })}>
    {(persistenceError || routeError) && <Message error>{routeError || persistenceError}</Message>}
    {scene.screen === 'home' && <Home last={preferences.lastMode} config={configFor(preferences.lastMode)}
      resume={checkpoint.current} onQuick={quick} onCombined={() => void start('mixed', configFor('mixed'))} onSetup={setup} />}
    {scene.screen === 'setup' && <Setup key={scene.mode} mode={scene.mode} lexicon={lexicon}
      libraries={libraries} tempWords={scene.context?.temp.words}
      initial={scene.context?.config ?? configFor(scene.mode)}
      onBack={() => move(scene.context?.temp ? 'libraries' : 'home')} onLibraries={() => move('libraries')}
      onStart={(config) => void start(scene.mode, config, scene.context?.temp)} />}
    {scene.screen === 'libraries' && <Libraries libraries={libraries} lexicon={lexicon} onSave={saveLibrary}
      onDelete={removeLibrary} onTemp={(vocabulary) => void start('flash', {
        ...configFor('flash'), minutes: 5, ratio: 100, publicCategory: undefined, libraryIds: [], minLength: 1, maxLength: 40,
      }, vocabulary)} />}
    {scene.screen === 'stats' && <Statistics events={events.current} libraries={libraries} />}
    {scene.screen === 'settings' && <Settings theme={preferences.theme} offlineReady={offlineReady} install={install}
      lexicon={lexicon} onTheme={(theme) => setPrefs({ ...prefs.current, theme })} onInstall={onInstall}
      onExport={async () => {
        await lastWrite.current;
        const data = await storage.read();
        const combined = new Map(data.events.map((event) => [event.id, event]));
        for (const event of unsaved.current.values()) combined.set(event.id, event);
        downloadJson('katakana-trainer-' + localDay() + '.json', makeBackup({
          ...data, events: [...combined.values()], preferences: prefs.current,
          run: persistenceError ? checkpoint.current : data.run,
        }));
      }}
      onRestore={async (restored) => {
        const release = await lockTraining();
        if (!release) throw new Error('请先结束其他标签页的训练。');
        try {
          await lastWrite.current;
          await storage.replace(restored);
          prefs.current = restored.preferences;
          setPreferences(restored.preferences);
          setLibraries(restored.libraries);
          events.current = restored.events;
          checkpoint.current = restored.run;
          unsaved.current.clear();
          setKnowledge(new Knowledge(restored.events));
          setPersistenceError('');
        } finally {
          release();
        }
      }} />}
    {scene.screen === 'result' && <SessionResult run={scene.run} libraries={libraries} onHome={() => move('home')}
      onRepeat={() => void start(scene.run.mode, scene.run.config, temporaryVocabulary(scene.run))}
      onSaveTemp={async (name, target) => {
        const library = libraries.find((item) => item.id === target);
        if (target && !library) throw new Error('未找到目标词库。');
        const vocabulary = temporaryVocabulary(scene.run);
        if (!vocabulary) return;
        await saveLibrary(library ? { ...library, updatedAt: Date.now(), ...mergeVocabulary(library, vocabulary) }
          : { id: crypto.randomUUID(), name, ...vocabulary, updatedAt: Date.now() });
      }} />}
  </Shell>;
}

const container = document.getElementById('root');
if (!container) throw new Error('Application root missing');
createRoot(container).render(<Root />);
