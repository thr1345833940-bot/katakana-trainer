import { useMemo, useState } from 'react';
import { ArrowDownToLine, ArrowLeft, Bookmark, Play } from 'lucide-react';
import { exportVocabulary } from './import-words';
import { MODE_INFO, numberLabel, type Lexicon, type Library, type Mode, type SmartSource, type UntrainedScope } from './model';
import { SMART_DESCRIPTION, SMART_LABELS, type SmartVocabulary } from './smart-vocabulary';
import { downloadJson } from './storage';
import { Button, Heading } from './ui';
import { WordInformation } from './WordInformation';

export function SmartScope({ scope, lexicon, libraries, onChange }: {
  scope?: UntrainedScope; lexicon: Lexicon; libraries: readonly Library[];
  onChange: (scope: UntrainedScope) => void;
}) {
  const options: { label: string; scope: UntrainedScope }[] = [
    { label: '全部公共词汇', scope: { type: 'public' } },
    ...Object.keys(lexicon.counts).map(category => ({ label: '公共 · ' + category, scope: { type: 'public' as const, category } })),
    ...libraries.map(library => ({ label: '自定义 · ' + library.name, scope: { type: 'library' as const, id: library.id } })),
  ];
  const value = scope ? JSON.stringify(scope) : JSON.stringify(options[0].scope);
  return <label>尚未训练的词库范围
    <select value={value} onChange={event => {
      const chosen = options.find(option => JSON.stringify(option.scope) === event.target.value);
      if (chosen) onChange(chosen.scope);
    }}>
      {!options.some(option => JSON.stringify(option.scope) === value) && <option value={value}>原词库已不可用</option>}
      {options.map(option => <option key={JSON.stringify(option.scope)} value={JSON.stringify(option.scope)}>{option.label}</option>)}
    </select>
  </label>;
}

export function SmartLibrary({ source, smart, lexicon, libraries, onBack, onPractice, onUnmark }: {
  source: SmartSource; smart: SmartVocabulary; lexicon: Lexicon; libraries: Library[];
  onBack: () => void; onPractice: (mode: Mode, source: SmartSource, scope?: UntrainedScope) => void;
  onUnmark: (words: string[]) => void;
}) {
  const [scope, setScope] = useState<UntrainedScope>();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('recent');
  const [shown, setShown] = useState(40);
  const [selected, setSelected] = useState(new Set<string>());
  const [detail, setDetail] = useState('');
  const [mode, setMode] = useState<Mode>(source === 'timeouts' ? 'flash' : 'word');
  const entries = smart.entries(source, scope);
  const label = SMART_LABELS[source];
  const marked = source === 'marked';
  const untrained = source === 'unseen' || source === 'untested';
  const filtered = useMemo(() => {
    const needle = search.trim().normalize('NFKC').toLowerCase();
    const matches = entries.filter(({ word }) => {
      if (!needle || word.includes(needle)) return true;
      const meanings = smart.customDetails?.[word]?.meanings ?? lexicon.details?.[word]?.chineseMeanings;
      return meanings?.some(text => text.toLowerCase().includes(needle));
    });
    if (sort === 'weak') {
      const scores = new Map(matches.map(({ word }) => [word, smart.performance(word)]));
      matches.sort((a, b) => scores.get(b.word)! - scores.get(a.word)! || b.priority - a.priority);
    }
    return matches;
  }, [entries, search, sort, smart, lexicon]);
  const current = entries.filter(({ word }) => selected.has(word)).map(({ word }) => word);

  return <>
    <Button variant="quiet" className="back-link" onClick={onBack}><ArrowLeft size={17} /> 词库</Button>
    <Heading title={label}>{SMART_DESCRIPTION[source]}</Heading>
    <section className="panel setup-panel smart-tools">
      {untrained && <SmartScope scope={scope} lexicon={lexicon} libraries={libraries} onChange={value => {
        setScope(value); setShown(40); setDetail('');
      }} />}
      <div className="actions">
        <label>训练模式<select value={mode} onChange={event => setMode(event.target.value as Mode)}>
          {(['word', 'flash', 'flow', 'mixed'] as const).map(option =>
            <option key={option} value={option}>{MODE_INFO[option].label}</option>)}
        </select></label>
        <Button variant="primary" disabled={!entries.length} onClick={() => onPractice(mode, source, scope)}>
          <Play size={17} /> 开始专项训练
        </Button>
        <Button disabled={!entries.length} onClick={() =>
          downloadJson(label + '.json', exportVocabulary(label, smart.vocabulary(entries.map(entry => entry.word))))}>
          <ArrowDownToLine size={17} /> 导出词库
        </Button>
      </div>
    </section>
    <section className="panel setup-panel smart-items" aria-label={label}>
      <div className="actions">
        <label>搜索词汇<input type="search" value={search} onChange={event => {
          setSearch(event.target.value); setShown(40);
        }} placeholder="片假名或释义" /></label>
        {marked && <label>排序<select value={sort} onChange={event => setSort(event.target.value)}>
          <option value="recent">最近标记</option><option value="weak">训练薄弱优先</option>
        </select></label>}
        {marked && <Button disabled={!current.length} onClick={() => { onUnmark(current); setSelected(new Set()); }}>
          取消所选标记 {current.length ? `（${current.length}）` : ''}
        </Button>}
      </div>
      <p className="muted">{numberLabel(filtered.length)} 个词</p>
      {!filtered.length && <p>{search ? '没有符合搜索条件的词。' : marked || untrained ? '当前范围内没有符合条件的词。' : '样本不足或暂无符合条件的词。'}</p>}
      <ul className="smart-entries">
        {filtered.slice(0, shown).map(({ word, reason, priority }) => {
          const custom = smart.customDetails?.[word];
          const entry = lexicon.details?.[word];
          const meanings = custom?.meanings.length ? custom.meanings : entry?.chineseMeanings;
          return <li key={word}>
            <div className="smart-entry">
              {marked && <input type="checkbox" aria-label={'选择 ' + word} checked={selected.has(word)}
                onChange={event => setSelected(existing => {
                  const next = new Set(existing);
                  if (event.target.checked) next.add(word);
                  else next.delete(word);
                  return next;
                })} />}
              <button type="button" className="smart-word" aria-expanded={detail === word}
                onClick={() => setDetail(detail === word ? '' : word)}>
                <strong lang="ja">{word}</strong>
                {!!meanings?.length && <small>{meanings[0]}</small>}
                <small>{marked ? new Date(priority).toLocaleDateString() : reason}</small>
              </button>
              {marked && <Button aria-label={'取消标记 ' + word} title="取消标记" onClick={() => onUnmark([word])}>
                <Bookmark size={17} fill="currentColor" />
              </Button>}
            </div>
            {detail === word && <div className="smart-detail">
              <WordInformation word={word} custom={custom} publicEntry={entry} expandEnglish={false} localOnly={!!custom || !entry} />
            </div>}
          </li>;
        })}
      </ul>
      {filtered.length > shown && <Button onClick={() => setShown(shown + 40)}>显示更多</Button>}
    </section>
  </>;
}
