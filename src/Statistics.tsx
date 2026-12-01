import { useMemo, useState } from 'react';
import { BarChart3, ChevronRight } from 'lucide-react';
import { BASIC, CONTRACTED, VOICED } from './kana';
import { byDifficulty, byItem, daily, rollup, topConfusions, type Rollup } from './metrics';
import {
  durationLabel, median, MODE_INFO, msLabel, numberLabel, type Device, type Drill, type Input,
  type Library, type Observation,
} from './model';
import { Heading, Stat } from './ui';

function accuracy(row: Rollup) {
  return row.answered ? Math.round(row.correct / row.answered * 100) + '%' : '—';
}

function PerformanceTable({ rows }: { rows: (Rollup & { label: string })[] }) {
  return <div className="table-wrap"><table>
    <thead><tr><th scope="col">范围</th><th scope="col">作答</th><th scope="col">正确率</th><th scope="col">正确耗时中位数</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.label}><th scope="row">{row.label}</th><td>{row.answered}</td>
      <td>{accuracy(row)}</td><td>{msLabel(median(row.correctMs))}</td></tr>)}</tbody>
  </table></div>;
}

export function Statistics({ events, libraries }: { events: readonly Observation[]; libraries: Library[] }) {
  const [mode, setMode] = useState<Drill | ''>('');
  const [device, setDevice] = useState<Device | ''>('');
  const [input, setInput] = useState<Input | ''>('');
  const [choice, setChoice] = useState('ア');
  const [chart, setChart] = useState<'time' | 'shown'>('time');

  const history = useMemo(() => daily(events, 14), [events]);
  const answers = useMemo(() => events.filter((event): event is Extract<Observation, { type: 'answer' }> => event.type === 'answer' &&
    (!mode || mode === event.mode) && (!device || device === event.device) && (!input || input === event.input)),
  [events, mode, device, input]);
  const kana = useMemo(() => byItem(answers, 'kana'), [answers]);
  const wordAnswers = useMemo(() => byItem(answers, 'words'), [answers]);
  const realActivity = useMemo(() => byItem(events.filter((event) => event.type === 'time' || event.kind === 'real'), 'words'), [events]);
  const summary = rollup(answers);
  const today = history[history.length - 1];
  const hasFlashResults = history.some((day) => day.flashRecognized || day.flashTimeouts);
  const values = history.map((day) => chart === 'time' ? day.ms : day.shown);
  const maximum = Math.max(1, ...values);
  const confusions = topConfusions(answers);
  const slow = [...wordAnswers].filter(([, stats]) => stats.median != null)
    .sort((a, b) => b[1].median! - a[1].median!).slice(0, 8);
  const split = [
    { label: '单字符／拗音', ...rollup(answers.filter((a) => a.kind === 'kana')) },
    { label: '真实词 · 首次出现', ...rollup(answers.filter((a) => a.kind === 'real' && !a.familiar)) },
    { label: '真实词 · 曾出现', ...rollup(answers.filter((a) => a.kind === 'real' && a.familiar)) },
    { label: '生成的陌生组合', ...rollup(answers.filter((a) => a.kind === 'novel')) },
  ];
  const selected = kana.get(choice);

  const color = (char: string) => {
    const stats = kana.get(char);
    if (!stats?.answered) return 'unseen';
    const correct = stats.correct / stats.answered;
    return correct < 0.80 || (stats.median ?? Infinity) > 1200 ? 'needs-review' : 'stable';
  };

  return <>
    <Heading title="训练统计">训练量按曝光计算，正确率和耗时来自实际作答。</Heading>
    <div className="stats-kpis">
      <Stat label="今日训练时间" value={durationLabel(today.ms)} />
      <Stat label="今日曝光" value={numberLabel(today.shown)} />
      <Stat label="今日作答" value={numberLabel(today.answered)} />
      <Stat label="今日正确率" value={accuracy(today)} detail={'正确耗时 ' + msLabel(median(today.correctMs))} />
    </div>
    <section className="panel stats-panel">
      <div className="section-heading"><h2>最近 14 天</h2>
        <select aria-label="趋势指标" value={chart} onChange={(event) => setChart(event.target.value as typeof chart)}>
          <option value="time">训练时间</option><option value="shown">曝光次数</option>
        </select>
      </div>
      <div className="history-chart" aria-label="每日训练趋势">
        {history.map((day, index) => <div key={day.day} className="history-column">
          <div role="img" aria-label={day.day + ' · ' + (chart === 'time' ? durationLabel(day.ms) : day.shown + ' 次曝光')}
            title={day.day + ' · ' + (chart === 'time' ? durationLabel(day.ms) : day.shown + ' 次曝光')}
            className={index === history.length - 1 ? 'is-today' : ''}>
            <span style={{ height: 100 * values[index] / maximum + '%' }} /></div>
          <small>{index % 3 === 0 || index === history.length - 1 ? day.day.slice(5) : ''}</small>
        </div>)}
      </div>
      <details className="history-details"><summary>查看每日明细 <ChevronRight size={15} /></summary>
        <div className="table-wrap"><table><thead><tr><th scope="col">日期</th><th scope="col">活跃时间</th><th scope="col">曝光</th>
          <th scope="col">作答</th><th scope="col">正确率</th><th scope="col">正确耗时中位数</th>
          {hasFlashResults && <><th scope="col">闪读识别</th><th scope="col">闪读超时</th></>}</tr></thead>
          <tbody>{[...history].reverse().map((day) => <tr key={day.day}>
            <th scope="row">{day.day}</th><td>{durationLabel(day.ms)}</td><td>{day.shown}</td><td>{day.answered}</td>
            <td>{accuracy(day)}</td><td>{msLabel(median(day.correctMs))}</td>
            {hasFlashResults && <><td>{day.flashRecognized}</td><td>{day.flashTimeouts}</td></>}</tr>)}</tbody></table></div>
      </details>
    </section>

    <section className="panel stats-panel">
      <div className="section-heading"><h2>识别表现</h2><BarChart3 size={18} /></div>
      <div className="filters">
        <label>模式<select value={mode} onChange={(event) => setMode(event.target.value as typeof mode)}>
          <option value="">所有测试</option>
          {(['kana', 'contrast', 'word'] as const).map((item) => <option key={item} value={item}>{MODE_INFO[item].label}</option>)}
        </select></label>
        <label>设备<select value={device} onChange={(event) => setDevice(event.target.value as typeof device)}>
          <option value="">全部设备</option><option>手机</option><option>平板</option><option>电脑</option>
        </select></label>
        <label>输入方式<select value={input} onChange={(event) => setInput(event.target.value as typeof input)}>
          <option value="">全部输入</option><option>触屏</option><option>键盘</option><option>鼠标</option><option>其他</option>
        </select></label>
      </div>
      <div className="stats-kpis compact">
        <Stat label="实际作答" value={numberLabel(summary.answered)} />
        <Stat label="正确率" value={accuracy(summary)} />
        <Stat label="正确耗时中位数" value={msLabel(median(summary.correctMs))} />
      </div>
      <p className="muted">选择题耗时含选项阅读与操作。设备类型由浏览器的屏幕尺寸和指针能力估计。</p>
      <PerformanceTable rows={split} />
      <h3>不同词长</h3>
      <PerformanceTable rows={byDifficulty(answers)} />
    </section>

    <div className="stats-split">
      <section className="panel stats-panel">
        <h2>单字符热力图</h2>
        <div className="heat-legend"><span><i className="unseen" /> 未作答</span><span><i className="needs-review" /> 待加强</span>
          <span><i className="stable" /> 当前表现稳定</span></div>
        <div className="heat-grid" role="group" aria-label="基本假名表现">
          {BASIC.map((char) => <button type="button" key={char} lang="ja" aria-pressed={choice === char}
            className={color(char)} onClick={() => setChoice(char)}>{char}</button>)}
        </div>
        <details><summary>浊音、半浊音与拗音 <ChevronRight size={15} /></summary>
          <div className="heat-grid">{[...VOICED, ...CONTRACTED].map((char) => <button type="button" key={char} lang="ja"
            aria-pressed={choice === char} className={color(char)} onClick={() => setChoice(char)}>{char}</button>)}</div>
        </details>
        <p className="heat-detail"><b lang="ja">{choice}</b> {selected
          ? selected.answered + ' 次作答 · ' + accuracy(selected) + ' 正确 · ' + msLabel(selected.median)
          : '当前筛选范围暂无作答'}</p>
      </section>

      <section className="panel stats-panel">
        <h2>易混淆字符</h2>
        {confusions.length ? <ul className="metrics-list">{confusions.map(([pair, count]) =>
          <li key={pair}><strong lang="ja">{pair}</strong><span>{count} 次误选</span></li>)}</ul>
          : <p className="muted">暂无字符误选记录。</p>}
        <h3>耗时较长的单词</h3>
        {slow.length ? <ul className="metrics-list">{slow.map(([word, item]) => <li key={word}>
          <strong lang="ja">{word}</strong><span>{msLabel(item.median)} · {item.correct} 次正确</span></li>)}</ul>
          : <p className="muted">完成单词测试后显示。</p>}
      </section>
    </div>

    <section className="panel stats-panel">
      <h2>自定义词库覆盖</h2>
      {libraries.length ? <div className="table-wrap"><table>
        <thead><tr><th scope="col">词库</th><th scope="col">已见过</th><th scope="col">做过选择题</th><th scope="col">词数</th></tr></thead>
        <tbody>{libraries.map((library) => <tr key={library.id}><th scope="row">{library.name}</th>
          <td>{library.words.filter((word) => realActivity.get(word)?.shown).length}</td>
          <td>{library.words.filter((word) => realActivity.get(word)?.answered).length}</td><td>{library.words.length}</td>
        </tr>)}</tbody>
      </table></div> : <p className="muted">添加自定义词库后显示覆盖情况。</p>}
    </section>
  </>;
}
