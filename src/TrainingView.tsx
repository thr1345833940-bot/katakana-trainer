import {
  useCallback, useEffect, useLayoutEffect, useRef, useState,
  type CSSProperties, type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowLeft, ArrowRight, Bookmark, Check, Expand, Pause, Play, Settings2, SkipBack,
  SkipForward, Square, Timer, X,
} from 'lucide-react';
import {
  deviceType, durationLabel, isReading, localDay, MODE_INFO, SECONDS, type Card, type Config,
  type FlashResult, type Input, type Lexicon, type Observation, type Preferences, type RunState, type SpeechSetting, type Vocabulary,
} from './model';
import { confusedPairs } from './kana';
import { currentCard, Deck, fillCards, type Knowledge, phaseFor, phasesFor, type Pools } from './training';
import { Button, Kana, Message, ModeIcon, Segments } from './ui';
import { WordInformation } from './WordInformation';
import { primeSpeech, SPEECH_LABELS, speakText, stopSpeech } from './speech';

export interface TrainingProps {
  seed: RunState;
  resumed: boolean;
  pools: Pools;
  knowledge: Knowledge;
  lexicon: Lexicon;
  customDetails?: Vocabulary['details'];
  preferences: Preferences;
  onSpeech: (setting: SpeechSetting, enabled: boolean) => void;
  persistenceError: string;
  onCommit: (run: RunState | null, events: Observation[]) => void;
  onExit: () => void;
  onFinish: (run: RunState) => void;
  onDisplaySettings: (config: Config) => void;
}

const sourceNames = { public: '公共词库', custom: '自定义词库', novel: '陌生组合', kana: '' };

function inputFor(event: ReactMouseEvent<HTMLButtonElement>): Input {
  const pointer = (event.nativeEvent as PointerEvent).pointerType;
  if (pointer === 'touch' || pointer === 'pen') return '触屏';
  if (event.detail === 0) return '键盘';
  return pointer === 'mouse' ? '鼠标' : '其他';
}

function phaseDeadline(run: RunState) {
  const steps = phasesFor(run.mode, run.config.minutes);
  const total = steps.reduce((sum, phase) => sum + phase.seconds * 1000, 0);
  if (!total) return Infinity;
  const round = Math.floor(run.phaseIndex / steps.length);
  return round * total + steps.slice(0, run.phaseIndex % steps.length + 1)
    .reduce((sum, phase) => sum + phase.seconds * 1000, 0);
}

export function Training({ seed, resumed, pools, knowledge, lexicon, customDetails, preferences, onSpeech, persistenceError,
  onCommit, onExit, onFinish, onDisplaySettings }: TrainingProps) {
  const [run] = useState(() => structuredClone(seed));
  const [deck] = useState(() => new Deck(pools, knowledge));
  const [device] = useState(deviceType);
  const [playing, setPlaying] = useState(!resumed && !document.hidden && !currentCard(run)?.wrongChoice);
  const [openedSettings, setOpenedSettings] = useState(false);
  const [detailCard, setDetailCard] = useState<Card | null>(null);
  const [speechIssue, setSpeechIssue] = useState('');
  const speechOwner = useRef({});
  const detailDialog = useRef<HTMLDialogElement>(null);
  const firstClick = useRef<{ card: Card; time: number; x: number; y: number } | null>(null);
  const [displaySecond, setDisplaySecond] = useState(Math.floor(run.elapsedMs / 1000));
  const [, redraw] = useState(0);
  const drive = useRef({ playing, ended: false, previous: 0, written: run.elapsedMs, second: displaySecond });
  const track = useRef<HTMLDivElement>(null);
  const flashProgress = useRef<HTMLSpanElement>(null);
  const stageOwner = useRef<HTMLElement>(null);
  const didInit = useRef(false);

  const phase = phaseFor(run);
  const effective = phase.mode;
  const reading = isReading(effective);
  const flash = effective === 'flash';
  const card = currentCard(run);
  const wrongChoice = card?.wrongChoice;
  const flashReview = flash && card?.flashResult === 'timeout';
  const marked = card && knowledge.get(card.item, card.kind)?.marked;
  const speechSetting = flash ? 'flashAutoSpeech' : 'flowAutoSpeech';

  function autoSpeak(word: Card) {
    speakText(speechOwner.current, word.item, 'ja', word.source === 'custom', issue => {
      if (issue) setSpeechIssue(previous => previous || '自动发音不可用，可尝试手动播放。');
    });
  }

  function base(at = Date.now()) {
    return { id: crypto.randomUUID(), runId: run.id, at, day: localDay(at), mode: phaseFor(run).mode, device };
  }

  function save(events: Observation[] = [], finished = false) {
    const delta = run.elapsedMs - drive.current.written;
    if (delta > 0) {
      const end = Date.now();
      const midnight = new Date(end).setHours(0, 0, 0, 0);
      const start = end - delta;
      const targetMs = isReading(phaseFor(run).mode) ? run.config.seconds * 1000 : undefined;
      const sessionMode = run.mode === 'mixed' ? run.mode : undefined;
      if (start < midnight) {
        events.push({ ...base(midnight - 1), type: 'time', ms: midnight - start, targetMs, sessionMode });
      }
      events.push({ ...base(end), type: 'time', ms: end - Math.max(start, midnight), targetMs, sessionMode });
      drive.current.written = run.elapsedMs;
    }
    onCommit(finished ? null : run, events);
  }

  function display(events: Observation[] = []) {
    const mode = phaseFor(run).mode;
    fillCards(run, deck, mode);
    const next = currentCard(run);
    if (run.cursor > run.shownThrough) {
      next.familiar = !!knowledge.get(next.item, next.kind)?.shown;
      run.shownThrough = run.cursor;
      events.push({ ...base(), type: 'show', item: next.item, kind: next.kind, source: next.source });
      run.totals.shown += 1;
    }
    save(events);
    redraw((id) => id + 1);
  }

  function pauseClock() {
    drive.current.playing = false;
    drive.current.previous = 0;
    setPlaying(false);
  }

  function stopPlaying(events: Observation[] = []) {
    pauseClock();
    save(events);
  }

  function startClock() {
    primeSpeech();
    drive.current.playing = true;
    drive.current.previous = 0;
    setPlaying(true);
  }

  function showDetails(card: Card, fromDoubleClick = false) {
    firstClick.current = null;
    if (drive.current.playing) stopPlaying();
    setDetailCard(card);
    if (fromDoubleClick && effective === 'flow' && preferences.flowAutoSpeech) autoSpeak(card);
  }

  function clickStage(event: ReactMouseEvent<HTMLElement>) {
    if (!event.detail || (event.target as Element).closest('button, summary')) return;
    const previous = firstClick.current;
    if (previous && event.timeStamp - previous.time <= 400 &&
        Math.hypot(event.clientX - previous.x, event.clientY - previous.y) <= 36) {
      showDetails(previous.card, true);
      return;
    }
    const cell = (event.target as Element).closest<HTMLElement>('[data-flow-index]');
    const selected = cell ? run.cards[Number(cell.dataset.flowIndex)] : currentCard(run);
    firstClick.current = selected?.kind === 'real'
      ? { card: selected, time: event.timeStamp, x: event.clientX, y: event.clientY }
      : null;
  }

  useLayoutEffect(() => {
    if (detailCard) detailDialog.current?.showModal();
  }, [detailCard]);

  function toggle() {
    if (drive.current.ended) return;
    if (drive.current.playing) stopPlaying();
    else if (!currentCard(run)?.wrongChoice && !(flash && card?.flashResult)) startClock();
  }

  function finish() {
    if (drive.current.ended) return;
    drive.current.ended = true;
    drive.current.playing = false;
    stopSpeech();
    save([], true);
    onFinish(structuredClone(run));
  }

  function advance(delta: number, remainder = 0, events: Observation[] = []) {
    if (run.cursor + delta < run.sequenceStart || drive.current.ended) return;
    if (delta < 0) pauseClock();
    stopSpeech();
    if (phaseFor(run).mode !== 'flow' || delta < 0) firstClick.current = null;
    run.cursor += delta;
    run.stepMs = remainder;
    if (phaseFor(run).mode === 'flash' && currentCard(run)?.flashResult) pauseClock();
    display(events);
  }

  function recordFlash(result: FlashResult): Observation[] {
    const item = currentCard(run);
    if (!item || item.flashResult) return [];
    item.flashResult = result;
    const key = result === 'recognized' ? 'flashRecognized' : 'flashTimeouts';
    run.totals[key] = (run.totals[key] ?? 0) + 1;
    return [{ ...base(), type: 'flash', result, ms: run.stepMs, targetMs: run.config.seconds * 1000,
      item: item.item, kind: item.kind, source: item.source }];
  }

  function nextFlash() {
    if (drive.current.ended) return;
    const item = currentCard(run);
    if (item?.flashResult) {
      startClock();
      advance(1);
      return;
    }
    if (!drive.current.playing) {
      advance(1);
      return;
    }
    frameRef.current(performance.now());
    if (drive.current.playing && !drive.current.ended && currentCard(run) === item) {
      advance(1, 0, recordFlash('recognized'));
    }
  }

  function answer(choice: string, input: Input) {
    const item = currentCard(run);
    if (!item?.correct || !drive.current.playing || item.wrongChoice || drive.current.ended) return;
    const hit = choice === item.correct;
    const time = Math.max(1, run.stepMs);
    const event: Observation = {
      ...base(), type: 'answer', item: item.item, kind: item.kind, source: item.source,
      hit, ms: time, input, familiar: !!item.familiar,
      confusions: hit ? [] : confusedPairs(item.item, choice),
    };
    run.totals.answered += 1;
    if (hit) {
      run.totals.correct += 1;
      run.totals.correctMs.push(time);
      advance(1, 0, [event]);
    } else {
      item.wrongChoice = choice;
      stopPlaying([event]);
    }
  }

  function nextAnswer() {
    if (!currentCard(run)?.wrongChoice || drive.current.ended) return;
    if (!document.hidden) startClock();
    advance(1);
  }

  function mark() {
    const item = currentCard(run);
    if (item?.kind !== 'real') return;
    const last = knowledge.markFor(item.item);
    const marked = !last || last.marked === false;
    if (marked) run.totals.marked += 1;
    else if (last.runId === run.id) run.totals.marked = Math.max(0, run.totals.marked - 1);
    save([{ ...base(), type: 'mark', item: item.item, kind: item.kind, source: item.source,
      markRevision: (last?.markRevision ?? 0) + 1, marked }]);
    redraw((id) => id + 1);
  }

  function nextPhase() {
    const limit = phasesFor(run.mode, run.config.minutes).length;
    if (run.config.minutes && run.phaseIndex + 1 >= limit) {
      finish();
      return;
    }
    save();
    stopSpeech();
    firstClick.current = null;
    run.phaseIndex += 1;
    run.cursor = 0;
    run.sequenceStart = 0;
    run.shownThrough = -1;
    run.stepMs = 0;
    run.cards = [];
    run.sourceBlock = [];
    display();
  }

  function setShift() {
    const progress = Math.min(1, run.stepMs / (run.config.seconds * 1000));
    track.current?.style.setProperty('--progress', String(progress));
    if (flashProgress.current) flashProgress.current.style.width = progress * 100 + '%';
  }

  const frameRef = useRef<(wall: number) => void>(() => undefined);
  frameRef.current = (wall) => {
    const clock = drive.current;
    if (!clock.playing || clock.ended) return;
    const deadline = phaseDeadline(run);
    const mode = phaseFor(run).mode;
    const wordDeadline = mode === 'flash' ? Math.max(0, run.config.seconds * 1000 - run.stepMs) : Infinity;
    const dt = clock.previous
      ? Math.min(250, Math.max(0, wall - clock.previous), Math.max(0, deadline - run.elapsedMs), wordDeadline)
      : 0;
    clock.previous = wall;
    run.elapsedMs += dt;
    const second = Math.floor(run.elapsedMs / 1000);
    if (clock.second !== second) {
      clock.second = second;
      setDisplaySecond(second);
    }
    if (run.elapsedMs >= deadline) {
      nextPhase();
      return;
    }
    run.stepMs += dt;
    if (isReading(mode)) setShift();
    if (run.stepMs >= run.config.seconds * 1000) {
      if (mode === 'flash') {
        const word = currentCard(run);
        const events = recordFlash('timeout');
        stopPlaying(events);
        if (word && events.length && preferences.flashAutoSpeech) autoSpeak(word);
      }
      else if (mode === 'flow') advance(1, run.stepMs - run.config.seconds * 1000);
    }
    if (run.elapsedMs - clock.written >= 4000) save();
  };

  const once = useRef(display);
  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    once.current();
  }, []);

  useLayoutEffect(() => { setShift(); }, [run.cursor, run.phaseIndex, run.config.seconds]);

  useEffect(() => {
    if (!playing) return;
    let handle = 0;
    const tick = (wall: number) => {
      frameRef.current(wall);
      if (drive.current.playing && !drive.current.ended) handle = requestAnimationFrame(tick);
    };
    handle = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(handle);
  }, [playing]);

  const lifecycle = useRef(stopPlaying);
  lifecycle.current = stopPlaying;
  useEffect(() => {
    const hide = () => {
      stopSpeech(speechOwner.current);
      if (drive.current.playing) lifecycle.current();
    };
    const visibility = () => { if (document.hidden) hide(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', hide);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pagehide', hide);
      stopSpeech(speechOwner.current);
    };
  }, []);

  const shortcut = useRef<(event: KeyboardEvent) => void>(() => undefined);
  shortcut.current = (event) => {
    if (detailCard || event.defaultPrevented || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (target?.matches('input, select, textarea, [contenteditable=true]')) return;
    if (event.key === 'Escape' && drive.current.playing) stopPlaying();
    else if (event.code === 'Space' && !target?.closest('button, summary')) {
      event.preventDefault();
      toggle();
    } else if (reading && event.key === 'ArrowLeft') advance(-1);
    else if ((reading || wrongChoice) && event.key === 'ArrowRight') {
      event.preventDefault();
      if (wrongChoice) nextAnswer();
      else if (flash) nextFlash();
      else advance(1);
    }
    else if (reading && event.key.toLowerCase() === 'm') mark();
    else if (!reading && /^[1-4]$/.test(event.key)) {
      const choice = card?.options?.[Number(event.key) - 1];
      if (choice) answer(choice, '键盘');
    }
  };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => shortcut.current(event);
    window.addEventListener('keydown', keydown);
    return () => window.removeEventListener('keydown', keydown);
  }, []);

  function configure(patch: Partial<Config>) {
    if (patch.seconds) save();
    run.config = { ...run.config, ...patch };
    if (patch.seconds) run.stepMs = 0;
    onDisplaySettings(run.config);
    save();
    redraw((id) => id + 1);
  }

  const fullScreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await stageOwner.current?.requestFullscreen();
    } catch {
      // The training layout already fills the viewport without this optional API.
    }
  }, []);

  const availableTime = run.config.minutes ? Math.max(0, run.config.minutes * 60 - displaySecond) : displaySecond;
  const right = run.totals.answered ? Math.round(run.totals.correct / run.totals.answered * 100) + '%' : '—';
  const direction = run.config.direction;
  const instruction = effective === 'contrast' ? '选出对应的片假名'
    : flash ? '认出后点下一个' : reading ? '读出或默读片假名' : '选出对应的平假名';
  const options = card?.options ?? [];
  function information(item: Card) {
    return {
      word: item.item,
      custom: item.source === 'custom' ? customDetails?.[item.item] : undefined,
      publicEntry: lexicon.details?.[item.item],
      expandEnglish: flash,
      localOnly: item.source === 'custom',
    };
  }

  const detailInfo = detailCard ? information(detailCard) : undefined;
  const detailCategory = (detailCard?.source === 'public' && run.config.publicCategory) || detailInfo?.publicEntry?.category;

  return <main ref={stageOwner} className="training">
    {detailCard && detailInfo && <dialog ref={detailDialog} className="word-details" aria-labelledby="word-details-title"
      onClose={() => { stopSpeech(speechOwner.current); setDetailCard(null); }}>
      <div className="word-details-heading">
        <div><h2 id="word-details-title" lang="ja">{detailCard.item}</h2>
          {detailCategory && <p>{detailCategory}</p>}</div>
        <Button variant="quiet" className="icon-button" aria-label="关闭词条详情"
          onClick={() => detailDialog.current?.close()}><X size={20} /></Button>
      </div>
      <WordInformation key={detailCard.item} {...detailInfo} />
      {speechIssue && <p className="speech-issue" role="status">{speechIssue}</p>}
    </dialog>}
    <header className="training-header">
      <Button className="icon-button" variant="quiet" aria-label="返回训练台" title="保存并返回训练台"
        onClick={() => { stopSpeech(); stopPlaying(); onExit(); }}><ArrowLeft size={21} /></Button>
      <div className="training-title">
        <span className="mode-icon"><ModeIcon mode={effective} size={18} /></span>
        <div><h1>{MODE_INFO[effective].label}</h1>
          {run.mode === 'mixed' && <small>综合训练 · 第 {run.phaseIndex % 6 + 1} / 6 段</small>}</div>
      </div>
      <span className="training-clock" aria-label={run.config.minutes ? '剩余时间' : '已训练时间'}>
        <Timer size={16} /> {durationLabel(availableTime * 1000)}
      </span>
      {document.fullscreenEnabled && <Button className="icon-button fullscreen-button" variant="quiet"
        title="全屏" aria-label="切换全屏" onClick={() => void fullScreen()}><Expand size={18} /></Button>}
      <Button className="icon-button" variant={openedSettings ? 'neutral' : 'quiet'} aria-label="训练显示设置"
        aria-expanded={openedSettings} onClick={() => { if (playing) stopPlaying(); setOpenedSettings(!openedSettings); }}>
        <Settings2 size={19} /></Button>
    </header>
    {persistenceError && <Message error>{persistenceError}</Message>}
    {openedSettings && <section className="live-settings" aria-label="训练显示设置">
      {reading && <label>{flash ? '每词限时' : '速度'}<select aria-label="训练中速度" value={run.config.seconds}
        onChange={(event) => configure({ seconds: Number(event.target.value) as Config['seconds'] })}>
        {SECONDS.map((second) => <option key={second} value={second}>{second} 秒/词</option>)}
      </select></label>}
      {reading && <label className="check-control auto-speech-option">
        <input type="checkbox" checked={!!preferences[speechSetting]} onChange={event => {
          if (!event.target.checked) stopSpeech(speechOwner.current);
          else primeSpeech();
          onSpeech(speechSetting, event.target.checked);
        }} /> {SPEECH_LABELS[speechSetting]}
      </label>}
      <label>字号 <output>{run.config.size}</output><input aria-label="训练中字号" type="range" min={24} max={116} step={4}
        value={run.config.size} onChange={(event) => configure({ size: Number(event.target.value) })} /></label>
      <Segments label="训练中排版" selected={direction} items={[{ value: 'horizontal', label: '横排' }, { value: 'vertical', label: '竖排' }]}
        onChange={(value) => configure({ direction: value })} />
      <Segments label="训练中字体" selected={run.config.font} items={[{ value: 'sans', label: '黑体' }, { value: 'serif', label: '明朝体' }]}
        onChange={(font) => configure({ font })} />
      {effective === 'flow' && <>
        <label>词间距 <output>{run.config.lineGap}</output><input aria-label="训练中词间距" type="range" min={8} max={80} step={4}
          value={run.config.lineGap} onChange={(event) => configure({ lineGap: Number(event.target.value) })} /></label>
        <label>显示密度<select aria-label="训练中显示密度" value={run.config.density}
          onChange={(event) => configure({ density: Number(event.target.value) as Config['density'] })}>
          <option value="3">疏</option><option value="5">适中</option><option value="7">密</option>
        </select></label>
      </>}
    </section>}

    <div className={'training-main' + (reading ? ' is-reading' : '')}>
      <div className="training-meta">
        <span>{flashReview ? '本词超时，查看词义' : wrongChoice ? '答错，查看正确答案' : playing ? instruction : '已暂停'}</span>
        {card?.source === 'public'
          ? <a href="./lexicon-license.html" target="_blank" rel="noopener">公共词库</a>
          : <span>{card ? sourceNames[card.source] : ''}</span>}
      </div>
      <section className={'reading-stage ' + direction + (effective === 'flow' ? ' flow-stage' : '') +
        (flash ? ' flash-stage' : '') + (flashReview ? ' flash-revealed' : '')}
        aria-label="题目" data-testid="reading-stage" onClick={clickStage}
        tabIndex={card?.kind === 'real' ? 0 : undefined}
        title={card?.kind === 'real' ? '双击或按 Enter 查看词条详情' : undefined}
        onKeyDown={(event) => {
          if (event.target === event.currentTarget && event.key === 'Enter' && !event.repeat && card?.kind === 'real') {
            event.preventDefault();
            showDetails(card);
          }
        }}>
        {effective === 'flow' ? <>
          <div className="flow-guide" aria-hidden="true" />
          <div className="flow-track" ref={track} style={{
            '--gap': run.config.lineGap + 'px', '--max-font': run.config.size + 'px', '--density': run.config.density,
          } as CSSProperties}>
            {run.cards.map((word, index) => {
              const offset = index + run.sequenceStart - run.cursor;
              const before = offset === -1;
              if (offset < -2 || offset > Math.ceil(run.config.density * 0.63)) return null;
              return <div key={index + run.sequenceStart} aria-hidden={offset !== 0}
                className={'flow-cell' + (offset === 0 ? ' current' : before ? ' before' : '')}
                style={{ '--offset': offset } as CSSProperties} data-flow-index={index}
                data-testid={offset === 0 ? 'prompt' : undefined}>
                <Kana word={word.item} config={run.config} />
              </div>;
            })}
          </div>
        </> : card && <Kana word={card.cue} config={run.config} className="prompt" />}
        {flash && !flashReview && <div className="flash-timer" aria-hidden="true"><span ref={flashProgress} /></div>}
        {flashReview && <div className="flash-review" aria-label="超时词义" aria-live="polite">
          <WordInformation key={card.item} {...information(card)} />
          {speechIssue && <p className="speech-issue" role="status">{speechIssue}</p>}
        </div>}
        {flash && <button type="button" className="flash-next" title="下一个（→）" aria-label="下一个"
          onClick={nextFlash}><span aria-hidden="true">下一个 →</span></button>}
        {!reading && <span role="status" className={'feedback' + (wrongChoice ? ' visible' : '')}>
          {wrongChoice && <>{effective === 'contrast' ? '正确字形' : '正确读法'} <b lang="ja">{card.correct}</b></>}
        </span>}
      </section>
      {!reading && <div className={'answers' + (options.length === 3 ? ' three' : '')} role="group" aria-label="答案选项">
        {options.map((choice, index) => {
          const feedbackStyle = wrongChoice ? choice === card.correct ? ' correct'
            : choice === wrongChoice ? ' incorrect' : '' : '';
          return <button type="button" key={index} lang="ja" className={'answer' + feedbackStyle}
            style={{ '--answer-length': [...choice].length } as CSSProperties}
            disabled={!playing} onClick={(event) => answer(choice, inputFor(event))}>
            <kbd aria-hidden="true">{index + 1}</kbd><span>{choice}</span>
            {feedbackStyle === ' correct' && <Check size={16} aria-hidden="true" />}
          </button>;
        })}
      </div>}
    </div>

    <footer className="training-footer">
      <div className="training-counts">
        {flash ? <><span><b>{run.totals.flashRecognized ?? 0}</b> 已识别</span><span><b>{run.totals.flashTimeouts ?? 0}</b> 超时</span></>
          : reading ? <><span><b>{run.totals.shown}</b> 次曝光</span><span><b>{run.totals.marked}</b> 个标记</span></>
          : <><span><b>{run.totals.answered}</b> 题作答</span><span><b>{right}</b> 正确率</span></>}
      </div>
      <div className="transport">
        {reading && <Button aria-label="上一个词" title="上一个词（←）"
          disabled={run.cursor <= run.sequenceStart} onClick={() => advance(-1)}><SkipBack size={17} /><span>上一个</span></Button>}
        {wrongChoice
          ? <Button variant="primary" title="下一题（→）" onClick={nextAnswer}>下一题<ArrowRight size={18} /></Button>
          : <Button variant={flash ? 'neutral' : 'primary'} disabled={flash && !!card?.flashResult} onClick={toggle}>
            {playing ? <Pause size={18} /> : <Play size={18} />}{playing ? '暂停' : '继续'}</Button>}
        {reading && <>
          {!flash && <Button className="icon-button" aria-label="跳过当前词" title="跳过当前词（→）"
            onClick={() => advance(1)}><SkipForward size={18} /></Button>}
          <Button className={marked ? 'is-marked' : ''} aria-label="标记难词" aria-pressed={!!marked}
            title={marked ? '已标记，点击取消（M）' : '标记难词（M）'} onClick={mark}>
            <Bookmark size={17} fill={marked ? 'currentColor' : 'none'} /><span>{marked ? '已标记' : '标记'}</span>
          </Button>
        </>}
        <Button className="finish-button" onClick={finish}><Square size={17} /> 结束</Button>
      </div>
      <div className="live-hint">
        {reading ? <><ArrowRight size={13} /> {run.config.seconds} 秒{flash ? '限时' : '/词'}</>
          : <span>{wrongChoice ? '→ 下一题' : '键盘 1–4 作答'}</span>}
      </div>
    </footer>
    {phase.seconds > 0 && <div className="time-rule" aria-hidden="true">
      <span style={{ width: Math.max(0, 100 - (phaseDeadline(run) - run.elapsedMs) / phase.seconds / 10) + '%' }} />
    </div>}
  </main>;
}
