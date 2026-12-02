import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDownToLine, ArrowLeft, BookOpenText, ChevronRight, Clipboard, Pencil, Play, Plus, Trash2, Upload,
} from 'lucide-react';
import { exportVocabulary, FILE_LIMIT, importWords, mergeVocabulary, mergeWords, type ImportFormat, type ImportPreview } from './import-words';
import { normalizeWord } from './kana';
import { numberLabel, SMART_SOURCES, type Lexicon, type Library, type Mode, type SmartSource, type UntrainedScope, type Vocabulary } from './model';
import { downloadJson } from './storage';
import { Button, Heading, Message, Segments } from './ui';
import { SmartLibrary } from './SmartLibrary';
import { SMART_LABELS, type SmartVocabulary } from './smart-vocabulary';

interface Props {
  libraries: Library[];
  lexicon: Lexicon;
  onSave: (library: Library) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onTemp: (vocabulary: Vocabulary) => void;
  smart: SmartVocabulary;
  onPractice: (mode: Mode, source: SmartSource, scope?: UntrainedScope) => void;
  onUnmark: (words: string[]) => void;
}

type Section = { screen: 'list' | 'import' | 'new' } | { screen: 'edit'; id: string } | { screen: 'smart'; source: SmartSource };

export function Libraries({ libraries, lexicon, onSave, onDelete, onTemp, smart, onPractice, onUnmark }: Props) {
  const [section, setSection] = useState<Section>({ screen: 'list' });
  const editor = section.screen === 'edit' ? libraries.find((item) => item.id === section.id) : undefined;
  const list = () => setSection({ screen: 'list' });
  const saveNew = async (name: string, vocabulary: Vocabulary) => {
    const id = crypto.randomUUID();
    await onSave({ id, name, ...vocabulary, updatedAt: Date.now() });
    setSection({ screen: 'edit', id });
  };

  if (section.screen === 'import') return <ImportForm libraries={libraries} onBack={list} onCreate={saveNew}
    onMerge={async (id, vocabulary) => {
      const selected = libraries.find((item) => item.id === id);
      if (!selected) return;
      await onSave({ ...selected, ...mergeVocabulary(selected, vocabulary), updatedAt: Date.now() });
      setSection({ screen: 'edit', id });
    }} onTemp={onTemp} />;

  if (section.screen === 'new' || editor) return <LibraryEditor key={editor?.id ?? 'new'} library={editor} libraries={libraries}
    onBack={list} onSave={onSave} onCreate={saveNew} onDelete={async (id) => { await onDelete(id); list(); }} />;
  if (section.screen === 'smart') return <SmartLibrary key={section.source} source={section.source} smart={smart}
    lexicon={lexicon} libraries={libraries} onBack={list} onPractice={onPractice} onUnmark={onUnmark} />;

  return <>
    <Heading title="词库" tools={<>
      <Button onClick={() => setSection({ screen: 'new' })}><Plus size={17} /> 新建</Button>
      <Button variant="primary" onClick={() => setSection({ screen: 'import' })}><Upload size={17} /> 导入词汇</Button>
    </>} />

    <div className="library-layout">
      <section className="panel custom-library smart-library">
        <div className="section-heading"><h2>智能词库</h2></div>
        <div className="library-list">
          {SMART_SOURCES.map(source => <button key={source} type="button" onClick={() => setSection({ screen: 'smart', source })}>
            <span className="mode-icon"><BookOpenText size={18} /></span>
            <span><strong>{SMART_LABELS[source]}</strong><small>{source === 'unseen' || source === 'untested'
              ? '尚未训练 · 可选择词库范围' : numberLabel(smart.entries(source).length) + ' 个词'}</small></span>
            <ChevronRight size={18} />
          </button>)}
        </div>
      </section>
      <section className="panel public-library">
        <span className="page-mode-icon"><BookOpenText size={28} strokeWidth={1.6} /></span>
        <div><h2>公共词库</h2><p>内置 · 离线可用</p></div>
        <strong className="public-count">{numberLabel(lexicon.words.length)}<small> 个词</small></strong>
        <dl>{Object.entries(lexicon.counts).map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{numberLabel(count)}</dd></div>)}</dl>
        <a className="text-link" href="./lexicon-license.html">词库来源与许可 <ChevronRight size={14} /></a>
      </section>

      <section className="panel custom-library">
        <div className="section-heading"><h2>自定义词库</h2><span>{libraries.length} 个</span></div>
        {libraries.length ? <div className="library-list">
          {libraries.map((library) => <button type="button" key={library.id}
            onClick={() => setSection({ screen: 'edit', id: library.id })}>
            <span className="mode-icon"><BookOpenText size={18} /></span>
            <span><strong>{library.name}</strong><small>{numberLabel(library.words.length)} 个词</small></span>
            <ChevronRight size={18} />
          </button>)}
        </div> : <div className="empty-state">
          <Clipboard size={32} strokeWidth={1.4} />
          <h3>添加自己的训练材料</h3>
          <p>粘贴即将阅读的文章，提取片假名后即可开始专项训练。</p>
          <Button onClick={() => setSection({ screen: 'import' })}>粘贴文章 <ChevronRight size={16} /></Button>
        </div>}
      </section>
    </div>
  </>;
}

function ImportForm({ libraries, onBack, onCreate, onMerge, onTemp }: {
  libraries: Library[]; onBack: () => void; onCreate: (name: string, vocabulary: Vocabulary) => Promise<void>;
  onMerge: (id: string, vocabulary: Vocabulary) => Promise<void>; onTemp: (vocabulary: Vocabulary) => void;
}) {
  const [format, setFormat] = useState<ImportFormat>('text');
  const [raw, setRaw] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [edited, setEdited] = useState('');
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const corrected = useMemo(() => importWords(edited, 'list'), [edited]);

  function parse(text = raw, mode = format) {
    try {
      const next = importWords(text, mode);
      if (next.name) setName(next.name);
      setPreview(next);
      setEdited(next.words.join('\n'));
      setError(next.words.length ? '' : '未找到可导入的片假名。');
    } catch (err) {
      setPreview(null);
      setError((err as Error).message);
    }
  }

  async function fileChanged(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > FILE_LIMIT) {
      setError('文件超过 8 MB，请分批导入。');
      return;
    }
    const suffix = file.name.split('.').pop()?.toLowerCase();
    const mode = suffix === 'json' || suffix === 'csv' ? suffix : 'text';
    try {
      const text = await file.text();
      setRaw(text);
      setFormat(mode);
      setName(file.name.replace(/\.[^.]+$/u, '').slice(0, 80));
      parse(text, mode);
    } catch {
      setError('无法读取这个文件，请使用 UTF-8 文本。');
    }
  }

  function vocabulary(): Vocabulary {
    const details = Object.fromEntries(corrected.words.flatMap((word) =>
      preview?.details?.[word] ? [[word, preview.details[word]]] : []));
    return { words: corrected.words, details };
  }

  async function save(merge: boolean) {
    if (working || !corrected.words.length || corrected.invalid || corrected.limit) return;
    setWorking(true);
    try {
      if (merge) await onMerge(target, vocabulary());
      else await onCreate(name.trim(), vocabulary());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  const ready = !!corrected.words.length && !corrected.invalid && !corrected.limit;
  return <>
    <Button variant="quiet" className="back-link" onClick={onBack}><ArrowLeft size={17} /> 词库</Button>
    <Heading title="导入词汇">支持粘贴文本及 UTF-8 的 TXT、CSV、JSON 文件。</Heading>
    <div className="import-layout">
      <section className="panel setup-panel">
        <h2>原始材料</h2>
        <Segments label="输入格式" selected={format} items={[
          { value: 'text', label: '日文文章' }, { value: 'list', label: '每行一词' },
          { value: 'csv', label: 'CSV' }, { value: 'json', label: 'JSON' },
        ]} onChange={(value) => { setFormat(value); setPreview(null); setError(''); }} />
        <textarea aria-label="原始材料" placeholder="粘贴文章或词表…" value={raw} maxLength={FILE_LIMIT}
          onChange={(event) => { setRaw(event.target.value); setPreview(null); setError(''); }} />
        <div className="actions">
          <Button variant="primary" onClick={() => parse()} disabled={!raw.trim()}>提取并预览 <ChevronRight size={16} /></Button>
          <label className="button button-neutral file-control"><Upload size={16} /> 选择文件
            <input aria-label="导入词库文件" type="file" accept=".txt,.csv,.json,text/plain,text/csv,application/json"
              onChange={(event) => void fileChanged(event)} /></label>
        </div>
        <p className="muted">文章按连续的片假名片段提取。保存前可检查词边界与拼写。</p>
      </section>

      <section className="panel setup-panel" aria-label="导入预览">
        <div className="section-heading"><h2>导入预览</h2>{preview && <span>{numberLabel(corrected.words.length)} 个词</span>}</div>
        {error && <Message error>{error}</Message>}
        {!preview ? <p className="muted">提取后可以直接编辑词表，每行一个片假名词。</p> : <>
          <p className="muted">原始输入去除 {preview.duplicates} 个重复项，略过 {preview.invalid} 个无效项。</p>
          {preview.limit && <Message>已显示前 20,000 个有效词。需要保留其余词时，请分批导入。</Message>}
          {preview.details && <p className="muted">{numberLabel(Object.keys(preview.details).length)} 个词带词条详情，资料按拼写保留。</p>}
          <textarea aria-label="预览词表" lang="ja" value={edited} maxLength={FILE_LIMIT}
            onChange={(event) => setEdited(event.target.value)} />
          {!!(corrected.invalid || corrected.limit) && <Message error>请修正无效片假名或超出上限的行。</Message>}
          {!!corrected.duplicates && <p className="muted">保存时将合并 {corrected.duplicates} 个重复项。</p>}
          <Button variant="primary" onClick={() => onTemp(vocabulary())} disabled={!ready || working}>
            <Play size={17} /> 立即专项训练
          </Button>
          <div className="inline-form">
            <input aria-label="新词库名称" maxLength={80} onChange={(event) => setName(event.target.value)} value={name}
              placeholder="新词库名称" />
            <Button onClick={() => void save(false)} disabled={!ready || !name.trim() || working}>保存词库</Button>
          </div>
          {libraries.length > 0 && <div className="inline-form">
            <select aria-label="合并目标词库" value={target} onChange={(event) => setTarget(event.target.value)}>
              <option value="">选择词库</option>
              {libraries.map((library) => <option key={library.id} value={library.id}>{library.name}</option>)}
            </select>
            <Button onClick={() => void save(true)} disabled={!ready || !target || working}>合并到词库</Button>
          </div>}
        </>}
      </section>
    </div>
  </>;
}

function LibraryEditor({ library, libraries, onSave, onCreate, onDelete, onBack }: {
  library?: Library; libraries: Library[]; onSave: (library: Library) => Promise<void>;
  onCreate: (name: string, vocabulary: Vocabulary) => Promise<void>; onDelete: (id: string) => Promise<void>; onBack: () => void;
}) {
  const [name, setName] = useState(library?.name ?? '');
  const [entry, setEntry] = useState('');
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(80);
  const [edit, setEdit] = useState<string | null>(null);
  const [replacement, setReplacement] = useState('');
  const [mergeId, setMergeId] = useState('');
  const [deletePending, setDeletePending] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const normalizedFilter = filter.normalize('NFKC').trim();
  const words = library?.words.filter((word) => word.includes(normalizedFilter)) ?? [];
  const others = libraries.filter((item) => item.id !== library?.id);

  async function perform(action: () => Promise<void>) {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setWorking(false);
    }
  }
  function update(change: Partial<Pick<Library, 'name' | 'words' | 'details'>>) {
    if (!library) return Promise.resolve();
    return onSave({ ...library, ...change, updatedAt: Date.now() });
  }

  function add(event: FormEvent) {
    event.preventDefault();
    const value = normalizeWord(entry);
    if (!value) { setError('请输入最多 40 字符的片假名词。'); return; }
    if (library?.words.includes(value)) { setError('这个词已在词库中。'); return; }
    void perform(async () => { await update({ words: mergeWords(library?.words ?? [], [value]) }); setEntry(''); });
  }

  return <>
    <Button variant="quiet" className="back-link" onClick={onBack}><ArrowLeft size={17} /> 词库</Button>
    <Heading title={library?.name ?? '新建词库'} tools={library && <Button onClick={() =>
      downloadJson('katakana-vocabulary.json', exportVocabulary(library.name, library), 0)}>
      <ArrowDownToLine size={17} /> 导出 JSON
    </Button>}>{library && numberLabel(library.words.length) + ' 个词'}</Heading>
    {error && <Message error>{error}</Message>}
    <div className="library-layout">
      <div className="panel setup-panel">
        <h2>词库名称</h2>
        <form className="inline-form" onSubmit={(event) => {
          event.preventDefault();
          if (name.trim()) void perform(() => library ? update({ name: name.trim() }) : onCreate(name.trim(), { words: [] }));
        }}>
          <input aria-label="词库名称" value={name} maxLength={80} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" variant="primary" disabled={working || !name.trim() || library?.name === name.trim()}>
            {library ? '重命名' : '创建'}
          </Button>
        </form>
        {library && <>
          {others.length > 0 && <section>
            <h2>合并词汇</h2>
            <div className="inline-form">
              <select aria-label="合并来源" value={mergeId} onChange={(event) => setMergeId(event.target.value)}>
                <option value="">选择词库</option>
                {others.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}
              </select>
              <Button disabled={!mergeId || working} onClick={() => void perform(async () => {
                const source = others.find((item) => item.id === mergeId);
                if (source) await update(mergeVocabulary(library, source));
                setMergeId('');
              })}>合并</Button>
            </div>
            <small>合并后的词汇加入当前词库，重复词只保留一份。</small>
          </section>}
          <section>
            {!deletePending
              ? <Button variant="danger" onClick={() => setDeletePending(true)}><Trash2 size={16} /> 删除词库</Button>
              : <><p>删除「{library.name}」？历史作答仍可在统计中查看。</p><div className="actions">
                <Button onClick={() => setDeletePending(false)}>取消</Button>
                <Button variant="danger" disabled={working} onClick={() => void perform(() => onDelete(library.id))}>确定删除</Button>
              </div></>}
          </section>
        </>}
      </div>

      {library && <section className="panel setup-panel">
        <h2>词汇</h2>
        <form className="inline-form" onSubmit={add}>
          <input aria-label="添加片假名词" lang="ja" value={entry} onChange={(event) => setEntry(event.target.value)}
            placeholder="输入一个片假名词" maxLength={80} />
          <Button type="submit" variant="primary" disabled={working || !entry.trim()}><Plus size={16} /> 添加</Button>
        </form>
        <input type="search" aria-label="搜索当前词库" placeholder="搜索当前词库" value={filter}
          onChange={(event) => { setFilter(event.target.value); setLimit(80); }} />
        <ul className="word-list">
          {words.slice(0, limit).map((word) => <li key={word}>
            {edit === word ? <form className="inline-form" onSubmit={(event) => {
              event.preventDefault();
              const value = normalizeWord(replacement);
              if (!value) { setError('请输入有效的片假名词。'); return; }
              if (value !== word && library.words.includes(value)) { setError('这个词已在词库中。'); return; }
              void perform(async () => {
                const details = { ...library.details };
                const previous = details[word];
                if (value !== word && previous) {
                  delete details[word];
                  details[value] = previous;
                }
                await update({ words: library.words.map((item) => item === word ? value : item), details });
                setEdit(null);
              });
            }}>
              <input aria-label="修改片假名词" lang="ja" value={replacement} onChange={(event) => setReplacement(event.target.value)} />
              <Button type="submit" disabled={working}>保存</Button><Button onClick={() => setEdit(null)}>取消</Button>
            </form> : <>
              <span lang="ja">{word}</span>
              <Button variant="quiet" className="icon-button" aria-label={'编辑 ' + word}
                onClick={() => { setEdit(word); setReplacement(word); }}><Pencil size={15} /></Button>
              <Button variant="quiet" className="icon-button" aria-label={'移除 ' + word} disabled={working}
                onClick={() => void perform(() => {
                  const details = { ...library.details };
                  delete details[word];
                  return update({ words: library.words.filter((item) => item !== word), details });
                })}>
                <Trash2 size={15} />
              </Button>
            </>}
          </li>)}
        </ul>
        {!words.length && <p className="muted">{filter ? '没有匹配的词。' : '词库还没有词。'}</p>}
        {words.length > limit && <Button onClick={() => setLimit(limit + 80)}>显示更多</Button>}
      </section>}
    </div>
  </>;
}
