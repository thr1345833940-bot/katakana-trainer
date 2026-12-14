import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, BookOpen, ChevronRight, Headphones, Search, Star, Upload } from 'lucide-react';
import { Button, Heading, Message } from './ui';
import { StudyMaterial } from './StudyMaterial';
import { useStudyAudio } from './shadowing-audio';
import { useStudyMediaSession } from './shadowing-media-session';
import {
  loadBundledStudy, matchesStudy, studyItems, studyScope,
  type LocalStudyBatch, type ReviewCollection, type StudyItem, type StudyMode, type StudyPlayback, type StudyProgress, type StudySelection,
} from './shadowing-data';
import type { Storage } from './storage';
import './shadowing.css';

const byTitle = (a: string, b: string) => a.localeCompare(b, 'ja');

function errorText(error: unknown) {
  return error instanceof Error ? error.message : '请重试。';
}

function playbackSettings(selection: StudySelection | undefined, progress?: StudyProgress): StudyPlayback {
  return selection?.playback ?? { repeats: 0, intervalSec: progress?.loopIntervalSec ?? 0, continuous: false, speed: 1 };
}

export default function Shadowing({ storage }: { storage: Storage }) {
  const [bundled, setBundled] = useState<StudyItem[]>([]);
  const [local, setLocal] = useState<LocalStudyBatch[]>([]);
  const [progress, setProgress] = useState<Record<string, StudyProgress>>({});
  const progressRef = useRef<Record<string, StudyProgress>>({});
  const [collections, setCollections] = useState<ReviewCollection[]>([]);
  const [collectionId, setCollectionId] = useState('');
  const [selection, setSelection] = useState<StudySelection>();
  const selectionRef = useRef<StudySelection | undefined>(undefined);
  const player = useStudyAudio();
  const onCompleted = useRef<(key: string) => void>(() => {});
  const [active, setActive] = useState(false);
  const [pickingSentence, setPickingSentence] = useState(false);
  const [loading, setLoading] = useState(true);
  const [catalogError, setCatalogError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [notice, setNotice] = useState('');
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState('');
  const [expressionOnly, setExpressionOnly] = useState(false);
  const [category, setCategory] = useState('');
  const [theme, setTheme] = useState('');
  const [batch, setBatch] = useState('');
  const [favoriteOnly, setFavoriteOnly] = useState(false);
  const [addingCollection, setAddingCollection] = useState(false);
  const [collectionName, setCollectionName] = useState('');

  useEffect(() => {
    let mounted = true;
    void Promise.allSettled([loadBundledStudy(), storage.readShadowing()]).then(([official, saved]) => {
      if (!mounted) return;
      if (official.status === 'fulfilled') setBundled(official.value);
      else setCatalogError(errorText(official.reason));
      if (saved.status === 'fulfilled') {
        const data = saved.value;
        const map = Object.fromEntries(data.progress.map(value => [value.key, value]));
        progressRef.current = map;
        setProgress(map);
        setLocal(data.batches);
        setCollections(data.collections);
        selectionRef.current = data.selection;
        setSelection(data.selection);
      } else setSaveError('无法读取本机学习记录。' + errorText(saved.reason));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [storage]);

  const items = useMemo(() => {
    const localIds = new Set(local.map(value => value.manifest.batchId));
    return [...bundled.filter(item => !localIds.has(item.batch.batchId)),
      ...local.flatMap(value => studyItems(value.manifest, value.audio))]
      .sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
  }, [bundled, local]);
  const lookup = useMemo(() => new Map(items.map(item => [item.key, item])), [items]);
  const batchOptions = useMemo(() => [...new Map(items.map(item => [item.batch.batchId, item.batch])).values()], [items]);
  const categoryOptions = useMemo(() => [...new Set(items.map(item => item.segment.category))].sort(byTitle), [items]);
  const themeOptions = useMemo(() => [...new Set(items.map(item => item.segment.theme ?? item.batch.theme))].sort(byTitle), [items]);
  const collection = collections.find(value => value.id === collectionId);
  const members = collection ? new Set(collection.keys) : undefined;
  const filtered = items.filter(item =>
    (!members || members.has(item.key)) &&
    (!batch || batch === item.batch.batchId) &&
    (!category || category === item.segment.category) &&
    (!theme || theme === (item.segment.theme ?? item.batch.theme)) &&
    (!favoriteOnly || progress[item.key]?.favorite) &&
    matchesStudy(item, query, expressionOnly));
  const current = selection && lookup.get(selection.key);
  const queue = selection?.queue?.filter(key => lookup.has(key)) ?? items.map(item => item.key);
  const position = current ? queue.indexOf(current.key) : -1;

  const settings = playbackSettings(selection, current && progress[current.key]);
  const scope = current ? studyScope(current.segment, progress[current.key]?.sentence) : undefined;

  function saveSelection(next: StudySelection) {
    selectionRef.current = next;
    setSelection(next);
    void storage.saveShadowingSelection(next).catch(error => setSaveError('无法保存上次打开的材料。' + errorText(error)));
  }

  function update(key: string, patch: Partial<Omit<StudyProgress, 'key'>>) {
    const next = { ...progressRef.current[key], key, ...patch };
    progressRef.current = { ...progressRef.current, [key]: next };
    setProgress(progressRef.current);
    void storage.saveShadowingProgress(next).catch(error => setSaveError('无法保存本机学习进度。' + errorText(error)));
  }

  function loadTrack(item: StudyItem, index: number | null | undefined, settings: StudyPlayback, autoplay: boolean, restored?: number) {
    const { clip, index: sentenceIndex } = studyScope(item.segment, index);
    const source = typeof item.audio === 'string'
      ? new URL('clips/' + item.segment.id + '/' + (sentenceIndex === null ? 'all' : 's' + (sentenceIndex + 1)) + '.mp3', item.audio).href
      : item.audio;
    player.load({
      source, clip, position: restored,
      save: seconds => update(item.key, { position: seconds }),
      complete: () => { if (sentenceIndex === null) onCompleted.current(item.key); },
    }, settings, autoplay);
  }

  function enter(next: StudySelection, autoplay = false) {
    const item = lookup.get(next.key);
    if (!item) return;
    const saved = progressRef.current[item.key];
    const playback = playbackSettings(next, saved);
    const index = autoplay ? null : saved?.sentence;
    loadTrack(item, index, playback, autoplay, autoplay ? undefined : saved?.position);
    if (autoplay) update(item.key, { sentence: null, position: studyScope(item.segment, null).clip.startSec });
    saveSelection({ ...next, playback });
    setPickingSentence(false);
    setActive(true);
    window.scrollTo(0, 0);
  }

  function open(item: StudyItem, mode: StudyMode = 'learn') {
    enter({ key: item.key, mode, queue: filtered.map(value => value.key) });
  }

  function travel(offset: number, autoplay = player.isActive()) {
    const selected = selectionRef.current;
    if (!selected) return;
    const index = queue.indexOf(selected.key);
    const key = queue[index + offset];
    if (index >= 0 && key) enter({ ...selected, key }, autoplay);
  }

  onCompleted.current = key => {
    const selected = selectionRef.current;
    if (selected?.key === key && selected.playback?.continuous) travel(1, true);
  };

  function chooseSentence(index: number | null, autoplay = player.isActive()) {
    if (!current) return;
    const next = studyScope(current.segment, index);
    setPickingSentence(false);
    loadTrack(current, next.index, settings, autoplay);
    update(current.key, { sentence: next.index, position: next.clip.startSec });
  }

  function changeShadowScope(range: 'all' | 'single') {
    if (range === 'single') {
      player.pause();
      setPickingSentence(true);
    } else if (pickingSentence) {
      setPickingSentence(false);
    } else {
      chooseSentence(null);
    }
  }

  function changePlayback(playback: StudyPlayback) {
    if (!selectionRef.current) return;
    saveSelection({ ...selectionRef.current, playback });
    player.configure(playback);
  }

  const previous = position > 0 ? () => travel(-1) : undefined;
  const next = position >= 0 && position + 1 < queue.length ? () => travel(1) : undefined;
  useStudyMediaSession(active && current && selection && scope ? {
    title: selection.mode === 'dictation' ? '听写材料 ' + current.segment.id : current.segment.title,
    active: player.active, play: () => { if (!pickingSentence) player.play(); }, pause: player.pause,
    previous, next, speed: settings.speed, elapsed: Math.max(0, player.position - scope.clip.startSec),
    duration: scope.clip.endSec - scope.clip.startSec,
    seek: seconds => { if (!pickingSentence) player.seek(scope.clip.startSec + seconds); },
  } : undefined);

  function saveCollections(value: ReviewCollection[]) {
    setCollections(value);
    void storage.saveShadowingCollections(value).catch(error => setSaveError('无法保存复习集合。' + errorText(error)));
  }

  async function importArchive(file: File) {
    setImporting(true);
    setNotice('');
    try {
      const { importStudyArchive } = await import('./shadowing-import');
      const batches = await importStudyArchive(file);
      for (const value of batches) {
        const official = bundled.find(item => item.batch.batchId === value.manifest.batchId)?.batch;
        if (!official) continue;
        const sameText = official.segments.length === value.manifest.segments.length && official.segments.every((segment, index) =>
          segment.id === value.manifest.segments[index].id && segment.ja === value.manifest.segments[index].ja);
        const hash = official.audioSha256 && Array.from(
          new Uint8Array(await crypto.subtle.digest('SHA-256', await value.audio.arrayBuffer())),
          byte => byte.toString(16).padStart(2, '0'),
        ).join('');
        if (!sameText || !hash || hash !== official.audioSha256)
          throw new Error(value.manifest.batchId + ' 与内置批次同名。请给新材料使用不同的批次 ID。');
        value.manifest = {
          ...value.manifest, format: official.format,
          audioSource: value.manifest.audioSource ?? official.audioSource, audioSha256: official.audioSha256,
          alignment: value.manifest.format === 'shadowing-test-fixture' ? official.alignment : value.manifest.alignment,
          segments: value.manifest.segments.map((segment, index) => ({
            ...segment, timeline: segment.timeline ?? official.segments[index].timeline,
            titleFurigana: segment.titleFurigana ?? official.segments[index].titleFurigana,
            furigana: segment.furigana ?? official.segments[index].furigana,
          })),
        };
      }
      await storage.saveShadowingBatches(batches);
      setLocal(previous => [...previous.filter(existing => !batches.some(value =>
        value.manifest.batchId === existing.manifest.batchId)), ...batches]);
      setNotice('已导入 ' + batches.reduce((total, value) => total + value.manifest.segments.length, 0) + ' 条材料。');
    } catch (error) {
      setNotice('');
      setSaveError('导入失败。' + errorText(error));
    } finally {
      setImporting(false);
    }
  }

  const material = active && current && selection && scope ? { current, selection, scope } : undefined;
  return <>
    <audio {...player.elementProps} preload="metadata" hidden />
    {loading ? <Message>正在读取学习材料…</Message> : material ? <StudyMaterial item={material.current} mode={material.selection.mode}
      progress={progress[material.current.key] ?? { key: material.current.key }} update={patch => update(material.current.key, patch)}
      scope={material.scope} chooseSentence={chooseSentence} pickingSentence={pickingSentence} changeShadowScope={changeShadowScope}
      player={player} settings={settings} changePlayback={changePlayback}
      onBack={() => { player.close(); setActive(false); window.scrollTo(0, 0); }}
      onMode={mode => {
        player.pause();
        setPickingSentence(false);
        saveSelection({ ...material.selection, mode });
      }}
      previous={previous} next={next} saveError={saveError}
      queuePosition={Math.max(0, position)} queueSize={queue.length || 1} />
    : <div className="study-library">
    <Heading title="跟读・听写" tools={<label className="button button-neutral file-control study-import">
      <Upload size={16} />{importing ? '正在导入' : '导入 ZIP'}
      <input type="file" accept=".zip,application/zip" aria-label="导入学习资源 ZIP" disabled={importing}
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) { setSaveError(''); void importArchive(file); }
        }} />
    </label>}>日语短篇学习资料库</Heading>

    {catalogError && <Message error>{catalogError}</Message>}
    {saveError && <Message error>{saveError}</Message>}
    {notice && <Message>{notice}</Message>}

    {current && selection && <div className="study-resume">
      <Headphones size={21} />
      <div><span>上次学习</span><strong lang={selection.mode === 'dictation' ? undefined : 'ja'}>
        {selection.mode === 'dictation' ? '听写材料 ' + current.segment.id : current.segment.title}
      </strong></div>
      <Button variant="quiet" onClick={() => enter(selection)}>继续 <ArrowRight size={16} /></Button>
    </div>}

    <section className="study-filters" aria-label="筛选学习材料">
      <label className="study-search"><Search size={19} /><input type="search" aria-label="搜索学习材料"
        value={query} onChange={event => setQuery(event.currentTarget.value)} placeholder="搜索正文、知识锚点或表达" /></label>
      <div className="study-filter-options">
        <label>专题<select value={theme} onChange={event => setTheme(event.currentTarget.value)}>
          <option value="">全部专题</option>{themeOptions.map(value => <option key={value}>{value}</option>)}
        </select></label>
        <label>批次<select value={batch} onChange={event => setBatch(event.currentTarget.value)}>
          <option value="">全部批次</option>
          {batchOptions.map(value => <option key={value.batchId} value={value.batchId}>{value.batchId} · {value.title}</option>)}
        </select></label>
        <label>分类<select value={category} onChange={event => setCategory(event.currentTarget.value)}>
          <option value="">全部分类</option>{categoryOptions.map(value => <option key={value}>{value}</option>)}
        </select></label>
        {!!collections.length && <label>复习集合<select value={collectionId} onChange={event => setCollectionId(event.currentTarget.value)}>
          <option value="">全部材料</option>{collections.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
        </select></label>}
      </div>
      <div className="study-checks">
        <label className="check-control"><input type="checkbox" checked={expressionOnly}
          onChange={event => setExpressionOnly(event.currentTarget.checked)} />只搜语法与表达</label>
        <label className="check-control"><input type="checkbox" checked={favoriteOnly}
          onChange={event => setFavoriteOnly(event.currentTarget.checked)} />仅看收藏</label>
      </div>
    </section>

    <div className="study-results">
      <h2>{filtered.length} 条材料</h2>
      <div>
        <Button variant="quiet" disabled={!filtered.length} onClick={() => setAddingCollection(!addingCollection)}>保存为复习集合</Button>
        {collection && <Button variant="quiet" onClick={() => {
          saveCollections(collections.filter(value => value.id !== collection.id));
          setCollectionId('');
        }}>移除此集合</Button>}
      </div>
    </div>
    {addingCollection && <form className="study-collection-form" onSubmit={event => {
      event.preventDefault();
      const name = collectionName.trim();
      if (!name || !filtered.length) return;
      const newCollection = { id: crypto.randomUUID(), name, keys: filtered.map(item => item.key) };
      saveCollections([...collections, newCollection]);
      setCollectionId(newCollection.id);
      setAddingCollection(false);
      setCollectionName('');
    }}>
      <label>集合名称<input required maxLength={60} value={collectionName} onChange={event => setCollectionName(event.currentTarget.value)} /></label>
      <Button variant="primary" type="submit" disabled={!filtered.length}>保存</Button>
      <Button variant="quiet" onClick={() => setAddingCollection(false)}>取消</Button>
    </form>}
    {filtered.length ? <ul className="study-cards">
      {filtered.map(item => <li key={item.key}>
        <button type="button" onClick={() => open(item)}>
          <span className="study-card-glyph"><BookOpen size={18} /></span>
          <span className="study-card-text">
            <strong lang="ja">{item.segment.title}</strong>
            <small>{item.segment.category} · {item.batch.batchId} · {Math.ceil(
              (item.segment.timeline?.endSec ?? item.segment.endSec) - (item.segment.timeline?.startSec ?? item.segment.startSec)
            )} 秒</small>
          </span>
          {progress[item.key]?.favorite && <Star className="study-card-favorite" size={17} fill="currentColor" aria-label="已收藏" />}
          <ChevronRight className="study-card-arrow" size={19} aria-hidden="true" />
        </button>
      </li>)}
    </ul> : <Message>没有符合筛选条件的材料。</Message>}
  </div>}
  </>;
}
