import { useMemo, useState, type ReactNode } from 'react';
import { CHARACTERS, CONTRACTED, VOICED } from './kana';
import { byDifficulty, daily, rollup, STAT_RANGES, topConfusions, withinRange, type Rollup, type StatRange } from './metrics';
import {
  durationLabel, median, MODE_INFO, msLabel, numberLabel, type Config, type Library, type Mode, type Observation,
} from './model';
import { responseTarget } from './training';
import { Button, Heading, Stat } from './ui';
import { latestMark } from './marks';

type Tab = 'overview' | 'characters' | 'words' | 'reading';
type Answer = Extract<Observation, { type: 'answer' }>;
type Mark = Extract<Observation, { type: 'mark' }>;
type Specialize = (mode: Mode, preset: Partial<Config>, targetWords?: string[]) => void;

const TAB_LABELS: Record<Tab, string> = { overview: '总览', characters: '字符', words: '单词', reading: '连续阅读' };
const RANGES: Record<StatRange, string> = { today: '今天', week: '最近 7 天', month: '最近 30 天', all: '全部' };
const TAB_KEY = 'katakana-trainer.stats.tab';
const FOLD_KEY = 'katakana-trainer.stats.fold.';
const BASE_ROWS: (string | null)[][] = [
  ['ア', 'イ', 'ウ', 'エ', 'オ'], ['カ', 'キ', 'ク', 'ケ', 'コ'], ['サ', 'シ', 'ス', 'セ', 'ソ'],
  ['タ', 'チ', 'ツ', 'テ', 'ト'], ['ナ', 'ニ', 'ヌ', 'ネ', 'ノ'], ['ハ', 'ヒ', 'フ', 'ヘ', 'ホ'],
  ['マ', 'ミ', 'ム', 'メ', 'モ'], ['ヤ', null, 'ユ', null, 'ヨ'], ['ラ', 'リ', 'ル', 'レ', 'ロ'],
  ['ワ', null, null, null, 'ヲ'], ['ン', null, null, null, null],
];
const SEMI_VOICED = new Set([...'パピプペポ']);
const RANGE_ORDER = STAT_RANGES;

function accuracy(row: Pick<Rollup, 'answered' | 'correct'>) {
  return row.answered ? Math.round(row.correct / row.answered * 100) + '%' : '—';
}

function readSavedTab(): Tab {
  try {
    const value = localStorage.getItem(TAB_KEY);
    if (value === 'characters' || value === 'words' || value === 'reading' || value === 'overview') return value;
  } catch { /* local view preference is optional */ }
  return 'overview';
}

function Fold({ id, title, children, defaultOpen = false }: { id: string; title: string; children: ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(FOLD_KEY + id);
      return saved == null ? defaultOpen : saved === '1';
    } catch { return defaultOpen; }
  });
  return <details className="stats-fold" open={open} onToggle={(event) => {
    const next = event.currentTarget.open;
    if (next === open) return;
    setOpen(next);
    try { localStorage.setItem(FOLD_KEY + id, next ? '1' : '0'); } catch { /* optional */ }
  }}>
    <summary>{title}</summary><div className="stats-fold-content">{children}</div>
  </details>;
}

function Trend({ title, events, range, measure }: {
  title: string; events: readonly Observation[]; range: StatRange; measure: 'time' | 'shown' | 'answered';
}) {
  const count = range === 'all' ? 0 : range === 'today' ? 1 : range === 'week' ? 7 : 30;
  const rows = daily(events, count).slice(-30);
  const values = rows.map(row => measure === 'time' ? row.ms : measure === 'shown' ? row.shown : row.answered);
  const max = Math.max(1, ...values);
  const label = (value: number) => measure === 'time' ? durationLabel(value) : numberLabel(value) + (measure === 'shown' ? ' 次' : ' 次');
  return <section className="stats-trend" aria-label={title}>
    <h3>{title}</h3>
    {!events.length ? <p className="muted">所选时间范围暂无数据。</p> : <div className="history-chart" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
      {rows.map((row, index) => <div key={row.day} className="history-column">
        <div role="img" aria-label={row.day + ' · ' + label(values[index])} title={row.day + ' · ' + label(values[index])}
          className={index === rows.length - 1 ? 'is-today' : ''}>
          <span style={{ height: 100 * values[index] / max + '%' }} />
        </div>
        <small>{index % Math.max(1, Math.ceil(rows.length / 8)) === 0 || index === rows.length - 1 ? row.day.slice(5) : ''}</small>
      </div>)}
    </div>}
  </section>;
}

function ModeDistribution({ events }: { events: readonly Observation[] }) {
  const totals = new Map<Mode, number>();
  for (const event of events) if (event.type === 'time') {
    const mode = event.sessionMode ?? event.mode;
    totals.set(mode, (totals.get(mode) ?? 0) + event.ms);
  }
  const rows = [...totals].sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...rows.map(([, ms]) => ms));
  return <section className="stats-panel panel">
    <h2>训练模式使用时间</h2>
    {rows.length ? <ul className="mode-distribution">{rows.map(([mode, ms]) => <li key={mode}>
      <span>{MODE_INFO[mode].label}</span><span className="distribution-bar"><i style={{ width: 100 * ms / max + '%' }} /></span><strong>{durationLabel(ms)}</strong>
    </li>)}</ul> : <p className="muted">所选时间范围暂无训练时长记录。</p>}
  </section>;
}

function PerItem({ events, kind }: { events: readonly Observation[]; kind: 'kana' | 'words' }) {
  const buckets = new Map<string, Answer[]>();
  for (const event of events) {
    if (event.type !== 'answer' || (kind === 'kana') !== (event.kind === 'kana')) continue;
    const rows = buckets.get(event.item) ?? [];
    rows.push(event);
    buckets.set(event.item, rows);
  }
  return [...buckets].map(([item, answers]) => ({ item, answers, summary: rollup(answers) }));
}

function WeakWords({ events, type, onSpecialize }: { events: readonly Observation[]; type: 'errors' | 'slow'; onSpecialize: Specialize }) {
  const rows = PerItem({ events, kind: 'words' }).filter(({ answers, summary }) => {
    if (type === 'errors') return summary.answered >= 2 && (summary.answered - summary.correct) / summary.answered >= 0.25;
    return summary.correctMs.length >= 2 && (median(summary.correctMs) ?? 0) >= responseTarget(answers[0].item, 'real') * 1.25;
  }).sort((a, b) => type === 'errors'
    ? (b.summary.answered - b.summary.correct) / b.summary.answered - (a.summary.answered - a.summary.correct) / a.summary.answered
    : (median(b.summary.correctMs) ?? 0) / responseTarget(b.item, 'real') - (median(a.summary.correctMs) ?? 0) / responseTarget(a.item, 'real'));
  const words = rows.slice(0, 10).map(row => row.item);
  return <>
    {rows.length ? <ul className="metrics-list">{rows.slice(0, 10).map(({ item, answers, summary }) => <li key={item}>
      <Button className="metric-practice" onClick={() => onSpecialize('word', { minLength: [...item].length, maxLength: [...item].length }, [item])}>
        <strong lang="ja">{item}</strong><span>{type === 'errors'
          ? `${summary.answered - summary.correct}/${summary.answered} 次误答`
          : `${msLabel(median(summary.correctMs))} · ${summary.correct} 次正确`}</span>
      </Button>
    </li>)}</ul> : <p className="muted">{type === 'errors' ? '至少两次主动答题后显示易错词。' : '至少两次正确作答后显示识别缓慢词汇。'}</p>}
    {words.length > 1 && <Button onClick={() => onSpecialize('word', {}, words)}>练习这组词汇</Button>}
  </>;
}

function TimeoutWords({ events, onSpecialize }: { events: readonly Observation[]; onSpecialize: Specialize }) {
  const groups = new Map<string, Map<number, { attempts: number; timeouts: number }>>();
  for (const event of events) {
    if (event.type !== 'flash' || event.targetMs === undefined || event.kind !== 'real') continue;
    const limits = groups.get(event.item) ?? new Map<number, { attempts: number; timeouts: number }>();
    const row = limits.get(event.targetMs) ?? { attempts: 0, timeouts: 0 };
    row.attempts += 1;
    if (event.result === 'timeout') row.timeouts += 1;
    limits.set(event.targetMs, row);
    groups.set(event.item, limits);
  }
  const rows = [...groups].flatMap(([word, limits]) => [...limits].map(([limit, values]) => ({ word, limit, ...values })))
    .filter(row => row.attempts >= 2 && row.timeouts / row.attempts >= 0.5)
    .sort((a, b) => b.timeouts / b.attempts - a.timeouts / a.attempts);
  return rows.length ? <ul className="metrics-list">{rows.slice(0, 10).map(row => <li key={row.word + row.limit}>
    <Button className="metric-practice" onClick={() => onSpecialize('flash', {
      seconds: (row.limit / 1000) as Config['seconds'], minLength: [...row.word].length, maxLength: [...row.word].length,
    }, [row.word])}>
      <strong lang="ja">{row.word}</strong><span>{row.limit / 1000} 秒 · {row.timeouts}/{row.attempts} 次超时</span>
    </Button>
  </li>)}</ul> : <p className="muted">至少同一限时练习两次后显示，未记录限时的旧数据不计入。</p>;
}

export function Statistics({ events, libraries, onSpecialize }: {
  events: readonly Observation[]; libraries: Library[]; onSpecialize: Specialize;
}) {
  const [tab, setTab] = useState<Tab>(readSavedTab);
  const [range, setRange] = useState<StatRange>('week');
  const [characterMode, setCharacterMode] = useState<'' | 'kana' | 'contrast'>('');
  const [readingMode, setReadingMode] = useState<'' | 'flash' | 'flow'>('');
  const [chart, setChart] = useState<'time' | 'shown'>('time');
  const [choice, setChoice] = useState('ア');
  const [historyLimit, setHistoryLimit] = useState(30);

  const scoped = useMemo(() => withinRange(events, range), [events, range]);
  const allSummary = useMemo(() => rollup(events), [events]);
  const rangeSummary = useMemo(() => rollup(scoped), [scoped]);
  const answers = useMemo(() => scoped.filter((event): event is Answer => event.type === 'answer'), [scoped]);
  const quiz = useMemo(() => rollup(answers), [answers]);
  const readShows = scoped.filter((event): event is Extract<Observation, { type: 'show' }> => event.type === 'show' &&
    (event.mode === 'flash' || event.mode === 'flow'));
  const uniqueRead = new Set(readShows.map(event => event.item));
  const latestMarks = new Map<string, Mark>();
  for (const event of events) if (event.type === 'mark') latestMarks.set(event.item, latestMark(latestMarks.get(event.item), event));
  const activeMarks = [...latestMarks.values()].filter(event => event.marked !== false);

  const characterAnswers = answers.filter(event => event.kind === 'kana' && (!characterMode || event.mode === characterMode));
  const wordAnswers = answers.filter(event => event.kind === 'real');
  const readingEvents = scoped.filter(event => (event.mode === 'flash' || event.mode === 'flow') && (!readingMode || event.mode === readingMode));
  const charSummary = rollup(characterAnswers);
  const wordSummary = rollup(wordAnswers);
  const charByItem = useMemo(() => PerItem({ events: characterAnswers, kind: 'kana' }), [characterAnswers]);
  const selectedChar = charByItem.find(row => row.item === choice);
  const charPairs = topConfusions(characterAnswers);
  const charSpeedRatio = (row: ReturnType<typeof PerItem>[number]) => {
    const correct = row.answers.filter(answer => answer.hit);
    return (median(row.summary.correctMs) ?? 0) /
      (median(correct.map(answer => responseTarget(answer.item, 'kana', answer.mode))) ?? 950);
  };
  const slowChars = charByItem.filter(row => row.summary.correctMs.length >= 2 && charSpeedRatio(row) >= 1.25)
    .sort((a, b) => charSpeedRatio(b) - charSpeedRatio(a)).slice(0, 8);
  const lengthRows = byDifficulty(wordAnswers);
  const seenByItem = new Map<string, number>();
  const testByItem = new Set<string>();
  for (const event of scoped) {
    if (event.type === 'show' && event.kind !== 'kana') seenByItem.set(event.item, (seenByItem.get(event.item) ?? 0) + 1);
    if (event.type === 'answer' && event.mode === 'word' && event.kind === 'real') testByItem.add(event.item);
  }

  const flashEvents = readingEvents.filter((event): event is Extract<Observation, { type: 'flash' }> => event.type === 'flash' && event.mode === 'flash');
  const flashRecognized = flashEvents.filter(event => event.result === 'recognized').length;
  const flashTimeouts = flashEvents.filter(event => event.result === 'timeout').length;
  const flowTime = readingEvents.filter((event): event is Extract<Observation, { type: 'time' }> => event.type === 'time' && event.mode === 'flow');
  const flashLimitCounts = new Map<number, { attempts: number; timeouts: number }>();
  for (const event of flashEvents) if (event.targetMs !== undefined) {
    const row = flashLimitCounts.get(event.targetMs) ?? { attempts: 0, timeouts: 0 };
    row.attempts += 1;
    if (event.result === 'timeout') row.timeouts += 1;
    flashLimitCounts.set(event.targetMs, row);
  }
  const flowIntervals = new Map<number, number>();
  for (const event of flowTime) if (event.targetMs !== undefined)
    flowIntervals.set(event.targetMs, (flowIntervals.get(event.targetMs) ?? 0) + event.ms);
  const readingTime = readingEvents.filter(event => event.type === 'time').reduce((sum, event) => sum + event.ms, 0);
  const historyDays = daily(scoped, range === 'all' ? 0 : range === 'today' ? 1 : range === 'week' ? 7 : 30);
  const visibleHistory = historyDays.slice(-historyLimit).reverse();
  function selectTab(next: Tab) {
    setTab(next);
    try { localStorage.setItem(TAB_KEY, next); } catch { /* optional */ }
  }

  function startLength(row: { minLength: number; maxLength: number }) {
    const words = wordAnswers.filter(event => {
      const length = [...event.item.replaceAll('・', '')].length;
      return length >= row.minLength && length <= row.maxLength;
    }).map(event => event.item);
    const unique = [...new Set(words)];
    if (unique.length) onSpecialize('word', { minLength: row.minLength, maxLength: row.maxLength }, unique);
  }

  const characterColor = (char: string) => {
    const row = charByItem.find(item => item.item === char);
    if (!row?.summary.answered) return 'unseen';
    return row.summary.correct / row.summary.answered < 0.80 ||
      (median(row.summary.correctMs) ?? Infinity) > 1200 ? 'needs-review' : 'stable';
  };

  const accuracyDetail = quiz.answered
    ? `${quiz.correct}/${quiz.answered} 次主动测试作答；闪读确认不纳入正确率`
    : '暂无主动测试作答';

  return <>
    <Heading title="训练统计">范围：{RANGES[range]}。正确率只按主动测试计算，阅读确认、曝光和超时分开记录。</Heading>
    <div className="stats-toolbar">
      <div className="stats-tabs" role="tablist" aria-label="统计类别">
        {(['overview', 'characters', 'words', 'reading'] as const).map(item => <button key={item} type="button" role="tab"
          id={'stats-tab-' + item} aria-controls="stats-panel" aria-selected={tab === item} onClick={() => selectTab(item)}>
          {TAB_LABELS[item]}
        </button>)}
      </div>
      <div className="segments stats-range" role="group" aria-label="统计时间范围">
        {RANGE_ORDER.map(item => <button key={item} type="button" aria-pressed={range === item} onClick={() => setRange(item)}>{RANGES[item]}</button>)}
      </div>
    </div>
    <section id="stats-panel" role="tabpanel" aria-labelledby={'stats-tab-' + tab} className="stats-tab-panel">
      {tab === 'overview' && <>
        <div className="stats-kpis">
          <Stat label="累计训练时间" value={durationLabel(allSummary.ms)} />
          <Stat label={RANGES[range] + '训练时间'} value={durationLabel(rangeSummary.ms)} />
          <Stat label="实际作答数量" value={numberLabel(quiz.answered)} detail={accuracyDetail} />
          <Stat label="阅读词汇曝光" value={numberLabel(readShows.length)} detail={numberLabel(uniqueRead.size) + ' 个不同词汇'} />
          <Stat label="主动测试正确率" value={accuracy(quiz)} detail="闪读自报识别不计入" />
          <Stat label="正确作答中位耗时" value={msLabel(median(quiz.correctMs))} detail="仅统计主动测试的正确回答" />
        </div>
        <section className="panel stats-panel">
          <div className="section-heading"><h2>每日训练趋势</h2><label>指标
            <select aria-label="趋势指标" value={chart} onChange={event => setChart(event.target.value as typeof chart)}>
              <option value="time">训练时间</option><option value="shown">曝光次数</option>
            </select>
          </label></div>
          <Trend title={chart === 'time' ? '每日训练时间' : '每日词汇曝光'} events={scoped} range={range} measure={chart} />
        </section>
        <ModeDistribution events={scoped} />
        <Fold id="overview-history" title="详细训练历史">
          <div className="table-wrap"><table><thead><tr><th>日期</th><th>训练时间</th><th>曝光</th><th>主动测试</th><th>正确率</th></tr></thead>
            <tbody>{visibleHistory.map(day =>
              <tr key={day.day}><th>{day.day}</th><td>{durationLabel(day.ms)}</td><td>{day.shown}</td><td>{day.answered}</td><td>{accuracy(day)}</td></tr>)}</tbody></table></div>
          {range === 'all' && historyDays.length > visibleHistory.length && <Button onClick={() => setHistoryLimit(limit => limit + 30)}>加载更早记录</Button>}
        </Fold>
      </>}

      {tab === 'characters' && <>
        <div className="section-heading stats-subfilter"><div><h2>字符识别表现</h2><p className="muted">选择题正确率与正确回答耗时。</p></div>
          <label>训练模式<select aria-label="字符训练模式" value={characterMode} onChange={event => setCharacterMode(event.target.value as typeof characterMode)}>
            <option value="">全部字符测试</option><option value="kana">单字符识别</option><option value="contrast">相似字形辨别</option>
          </select></label>
        </div>
        <div className="stats-kpis compact">
          <Stat label="单字符主动作答" value={numberLabel(charSummary.answered)} />
          <Stat label="单字符识别正确率" value={accuracy(charSummary)} />
          <Stat label="正确作答中位耗时" value={msLabel(median(charSummary.correctMs))} />
        </div>
        <Fold id="character-map" title="单字符热力图" defaultOpen>
          <div className="heat-legend"><span><i className="unseen">·</i> 未作答</span><span><i className="needs-review">!</i> 待加强</span>
            <span><i className="stable">✓</i> 当前表现稳定</span></div>
          <div className="heat-grid gojuon-grid" role="group" aria-label="基本五十音表现">
            {BASE_ROWS.flatMap((row, ri) => row.map((char, ci) => char
              ? <button type="button" key={char} lang="ja" aria-label={char + ' · ' + (characterColor(char) === 'unseen' ? '未作答' : characterColor(char) === 'stable' ? '当前表现稳定' : '待加强')}
                aria-pressed={choice === char} data-status={characterColor(char)}
                className={characterColor(char)} onClick={() => setChoice(char)} title={char + ' · ' + characterColor(char)}>{char}</button>
              : <span key={ri + '-' + ci} aria-hidden="true" />))}
          </div>
          <p className="heat-detail"><b lang="ja" className={'heat-choice ' + characterColor(choice)}>{choice}</b> {selectedChar
            ? `${selectedChar.summary.answered} 次作答 · ${accuracy(selectedChar.summary)} 正确 · ${msLabel(median(selectedChar.summary.correctMs))}`
            : '所选范围暂无作答'}
            <Button disabled={!CHARACTERS.includes(choice)} onClick={() => onSpecialize('kana', { focusCharacters: [choice] })}>专项练习此字符</Button>
          </p>
          <Fold id="character-voiced" title="浊音">
            <div className="heat-grid extension-grid">{VOICED.filter(char => !SEMI_VOICED.has(char)).map(char => <button key={char} type="button" lang="ja"
              aria-label={char + ' · ' + (characterColor(char) === 'unseen' ? '未作答' : characterColor(char) === 'stable' ? '当前表现稳定' : '待加强')}
              aria-pressed={choice === char} data-status={characterColor(char)} className={characterColor(char)} onClick={() => setChoice(char)}>{char}</button>)}</div>
          </Fold>
          <Fold id="character-semi-voiced" title="半浊音">
            <div className="heat-grid extension-grid">{VOICED.filter(char => SEMI_VOICED.has(char)).map(char => <button key={char} type="button" lang="ja"
              aria-label={char + ' · ' + (characterColor(char) === 'unseen' ? '未作答' : characterColor(char) === 'stable' ? '当前表现稳定' : '待加强')}
              aria-pressed={choice === char} data-status={characterColor(char)} className={characterColor(char)} onClick={() => setChoice(char)}>{char}</button>)}</div>
          </Fold>
          <Fold id="character-contracted" title="拗音">
            <div className="heat-grid extension-grid">{CONTRACTED.map(char => <button key={char} type="button" lang="ja"
              aria-label={char + ' · ' + (characterColor(char) === 'unseen' ? '未作答' : characterColor(char) === 'stable' ? '当前表现稳定' : '待加强')}
              aria-pressed={choice === char} data-status={characterColor(char)} className={characterColor(char)} onClick={() => setChoice(char)}>{char}</button>)}</div>
          </Fold>
        </Fold>
        <Fold id="character-confusions" title="易混淆字符">
          {charPairs.length ? <ul className="metrics-list">{charPairs.map(([pair, count]) => {
            const [target, selectedWrong] = pair.split(' → ');
            return <li key={pair}><Button className="metric-practice" onClick={() => onSpecialize('contrast', { focusCharacters: [target, selectedWrong] })}>
              <strong lang="ja">{pair}</strong><span>{count} 次误选 · 练习这组字符</span>
            </Button></li>;
          })}</ul> : <p className="muted">所选范围暂无字符混淆记录。</p>}
        </Fold>
        <Fold id="character-slow" title="识别缓慢的字符">
          {slowChars.length ? <ul className="metrics-list">{slowChars.map(({ item, summary }) => <li key={item}>
            <Button className="metric-practice" onClick={() => onSpecialize('kana', { focusCharacters: [item] })}>
              <strong lang="ja">{item}</strong><span>{msLabel(median(summary.correctMs))} · {summary.correctMs.length} 次正确</span>
            </Button>
          </li>)}</ul> : <p className="muted">至少两次正确作答后显示。</p>}
        </Fold>
        <Fold id="character-trend" title="字符训练趋势">
          <Trend title="每日字符作答" events={characterAnswers} range={range} measure="answered" />
        </Fold>
      </>}

      {tab === 'words' && <>
        <div className="section-heading stats-subfilter"><div><h2>单词识别表现</h2><p className="muted">测试准确率基于主动选择题；闪读和曝光另行统计。</p></div>
          <p className="muted">包含单词测试及综合训练中的单词作答。</p>
        </div>
        <div className="stats-kpis compact">
          <Stat label="已测试词汇" value={numberLabel(new Set(wordAnswers.filter(event => event.mode === 'word').map(event => event.item)).size)} />
          <Stat label="单词主动作答" value={numberLabel(wordSummary.answered)} />
          <Stat label="单词识别正确率" value={accuracy(wordSummary)} />
          <Stat label="正确作答中位耗时" value={msLabel(median(wordSummary.correctMs))} />
        </div>
        <Fold id="word-length" title="不同长度单词" defaultOpen>
          <div className="table-wrap"><table><thead><tr><th>词长</th><th>作答</th><th>正确率</th><th>正确耗时中位数</th><th>专项训练</th></tr></thead>
            <tbody>{lengthRows.map(row => <tr key={row.label}><th>{row.label}</th><td>{row.answered}</td><td>{accuracy(row)}</td>
              <td>{msLabel(median(row.correctMs))}</td><td><Button disabled={!row.answered} onClick={() => startLength(row)}>练习</Button></td></tr>)}</tbody></table></div>
        </Fold>
        <Fold id="word-errors" title="经常出错的词">
          <WeakWords events={scoped.filter(event => event.type !== 'answer' || event.mode === 'word')} type="errors" onSpecialize={onSpecialize} />
        </Fold>
        <Fold id="word-slow" title="识别缓慢的词">
          <WeakWords events={scoped.filter(event => event.type !== 'answer' || event.mode === 'word')} type="slow" onSpecialize={onSpecialize} />
        </Fold>
        <Fold id="word-coverage" title="词库训练覆盖">
          {libraries.length ? <div className="table-wrap"><table><thead><tr><th>词库</th><th>已曝光词汇</th><th>已测试词汇</th><th>词数</th></tr></thead>
            <tbody>{libraries.map(library => {
              const membership = new Set(library.words);
              const seen = [...seenByItem].filter(([word]) => membership.has(word)).length;
              const tested = [...testByItem].filter(word => membership.has(word)).length;
              return <tr key={library.id}><th>{library.name}</th><td>{seen}</td><td>{tested}</td><td>{library.words.length}</td></tr>;
            })}</tbody></table></div> : <p className="muted">添加自定义词库后显示覆盖情况。</p>}
        </Fold>
        <Fold id="word-trend" title="单词测试趋势"><Trend title="每日单词主动作答" events={wordAnswers} range={range} measure="answered" /></Fold>
      </>}

      {tab === 'reading' && <>
        <div className="section-heading stats-subfilter"><div><h2>连续阅读记录</h2><p className="muted">曝光、闪读自报识别、超时与选择题正确率是不同口径。</p></div>
          <label>训练模式<select aria-label="连续阅读训练模式" value={readingMode} onChange={event => setReadingMode(event.target.value as typeof readingMode)}>
            <option value="">闪读与跑步机</option><option value="flash">连续闪读</option><option value="flow">片假名跑步机</option>
          </select></label>
        </div>
        <div className="stats-kpis compact">
          <Stat label="阅读训练时间" value={durationLabel(readingTime)} />
          <Stat label="阅读词汇曝光" value={numberLabel(readingEvents.filter(event => event.type === 'show').length)} />
          <Stat label="已浏览不同词汇" value={numberLabel(new Set(readingEvents.filter(event => event.type === 'show').map(event => event.item)).size)} />
          <Stat label="闪读手动确认" value={numberLabel(flashRecognized)} detail="自我报告，不等同客观答对" />
          <Stat label="闪读超时" value={numberLabel(flashTimeouts)} detail="和手动确认分开统计" />
          <Stat label="当前标记词汇" value={numberLabel(activeMarks.length)} detail="来自完整历史，不随范围筛选" />
          <Stat label="其他主动测试正确率" value={accuracy(quiz)} detail="单词和字符选择题；阅读自报不计入" />
          <Stat label="跑步机记录时间" value={durationLabel(flowTime.reduce((sum, event) => sum + event.ms, 0))} detail="曝光不代表已掌握" />
        </div>
        <Fold id="reading-flash-limits" title="闪读限时与历史表现">
          {flashLimitCounts.size ? <div className="table-wrap"><table><thead><tr><th>每词限时</th><th>手动确认</th><th>超时</th><th>专项训练</th></tr></thead>
            <tbody>{[...flashLimitCounts].sort((a, b) => a[0] - b[0]).map(([targetMs, row]) => <tr key={targetMs}>
              <th>{targetMs / 1000} 秒</th><td>{row.attempts - row.timeouts}</td><td>{row.timeouts}</td>
              <td><Button disabled={!row.timeouts} onClick={() => onSpecialize('flash', { seconds: (targetMs / 1000) as Config['seconds'] },
                [...new Set(flashEvents.filter(event => event.targetMs === targetMs && event.result === 'timeout').map(event => event.item))])}>练习超时词汇</Button></td>
            </tr>)}</tbody></table></div> : <p className="muted">旧记录没有保存每词限时；新训练会开始记录。当前范围暂无带限时的闪读样本。</p>}
          <TimeoutWords events={readingEvents} onSpecialize={onSpecialize} />
        </Fold>
        <Fold id="reading-flow-speed" title="跑步机训练间隔">
          <p className="muted">此处只记录采用的换词间隔，表示训练设置，不代表客观阅读能力提升。</p>
          {flowIntervals.size ? <div className="table-wrap"><table><thead><tr><th>每词间隔</th><th>累计使用</th></tr></thead>
            <tbody>{[...flowIntervals].sort((a, b) => a[0] - b[0]).map(([targetMs, ms]) => <tr key={targetMs}><th>{targetMs / 1000} 秒</th><td>{durationLabel(ms)}</td></tr>)}</tbody></table></div>
            : <p className="muted">旧记录没有保存跑步机间隔；新训练会开始记录。当前范围暂无带间隔的跑步机样本。</p>}
        </Fold>
        <Fold id="reading-activity" title="连续阅读训练趋势">
          <Trend title="阅读词汇曝光" events={readingEvents.filter(event => event.type === 'show')} range={range} measure="shown" />
          {readingMode !== 'flow' && <div className="reading-claims"><Stat label="闪读手动确认识别" value={flashRecognized} /><Stat label="闪读超时" value={flashTimeouts} /></div>}
        </Fold>
        <Fold id="reading-quiz" title="主动测试详细记录">
          <p className="muted">连续阅读曝光和手动确认都不计算为答对。只有主动选择题记录进入这里的正确率。</p>
          <Stat label="当前范围主动测试正确率" value={accuracy(quiz)} />
        </Fold>
      </>}
    </section>
  </>;
}
