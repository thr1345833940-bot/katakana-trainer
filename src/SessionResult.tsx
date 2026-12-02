import { useState } from 'react';
import { ArrowLeft, Play } from 'lucide-react';
import { durationLabel, median, MODE_INFO, msLabel, numberLabel, type Library, type RunState } from './model';
import { Button, Heading, Message, Stat } from './ui';

export function SessionResult({ run, libraries, onHome, onRepeat, onSaveTemp, onDiscardTemp }:
  { run: RunState; libraries: Library[]; onHome: () => void; onRepeat: () => void;
    onSaveTemp: (name: string, target?: string) => Promise<void>; onDiscardTemp: () => Promise<void> }) {
  const [name, setName] = useState('');
  const [target, setTarget] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(false);
  const [handled, setHandled] = useState(false);
  const [working, setWorking] = useState(false);
  const { totals } = run;

  async function save(merge: boolean) {
    if (working) return;
    setWorking(true);
    try {
      await onSaveTemp(name.trim(), merge ? target : undefined);
      setNotice(merge ? '已合并到词库。' : '已保存为新词库。');
      setError(false);
      setHandled(true);
    } catch (err) {
      setError(true);
      setNotice((err as Error).message);
    } finally {
      setWorking(false);
    }
  }

  async function discard() {
    setWorking(true);
    try {
      await onDiscardTemp();
      setHandled(true);
      setNotice('已丢弃临时词库。');
      setError(false);
    } catch (err) {
      setError(true);
      setNotice((err as Error).message);
    } finally { setWorking(false); }
  }

  const targets = libraries.filter(library => library.id !== run.tempLibraryId);

  return <>
    <Heading title="本次训练完成">{MODE_INFO[run.mode].label}</Heading>
    <div className="stats-kpis">
      <Stat label="训练时间" value={durationLabel(run.elapsedMs)} />
      <Stat label="曝光次数" value={numberLabel(totals.shown)} detail={totals.marked + ' 个标记'} />
      <Stat label="实际作答" value={numberLabel(totals.answered)}
        detail={totals.answered ? Math.round(totals.correct / totals.answered * 100) + '% 正确' : undefined} />
      <Stat label="正确耗时中位数" value={msLabel(median(totals.correctMs))} />
      {(run.mode === 'flash' || totals.flashRecognized !== undefined || totals.flashTimeouts !== undefined) && <>
        <Stat label="闪读限时识别" value={numberLabel(totals.flashRecognized ?? 0)} />
        <Stat label="闪读超时" value={numberLabel(totals.flashTimeouts ?? 0)} />
      </>}
    </div>
    {run.tempWords && <section className="panel setup-panel">
      <h2>临时词库 · {run.tempWords.length} 个词</h2>
      {notice && <Message error={error}>{notice}</Message>}
      {!handled && <>
        <div className="inline-form"><input aria-label="保存为新词库" placeholder="新词库名称" value={name} maxLength={80}
          onChange={(event) => setName(event.target.value)} />
          <Button disabled={!name.trim() || working} onClick={() => void save(false)}>保存词库</Button></div>
        {!!targets.length && <div className="inline-form"><select aria-label="合并到已有词库" value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="">选择已有词库</option>
          {targets.map((library) => <option key={library.id} value={library.id}>{library.name}</option>)}
        </select><Button disabled={!target || working} onClick={() => void save(true)}>合并</Button></div>}
        <Button variant="quiet" disabled={working} onClick={() => void discard()}>丢弃临时词库</Button>
      </>}
    </section>}
    <div className="actions result-actions">
      <Button onClick={onHome}><ArrowLeft size={17} /> 返回训练台</Button>
      <Button variant="primary" onClick={onRepeat} disabled={!!run.tempWords && handled}><Play size={17} /> 再练一次</Button>
    </div>
  </>;
}
