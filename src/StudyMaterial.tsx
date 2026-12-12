import { Fragment, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Languages, Pause, Play, Repeat2, RotateCcw, Star } from 'lucide-react';
import Markdown from 'react-markdown';
import { Button, Message, Segments } from './ui';
import { useStudyAudio } from './shadowing-audio';
import {
  comparableDictation, emptyAttempt, expressionGroups, sentenceText,
  type Clip, type DictationAttempt, type FuriganaAnnotation, type Mastery, type SentenceTiming, type StudyExpression,
  type StudyItem, type StudyMode, type StudyProgress,
} from './shadowing-data';

const modes = [
  { value: 'learn', label: '学习' },
  { value: 'shadow', label: '跟读' },
  { value: 'recite', label: '背诵' },
  { value: 'dictation', label: '听写' },
] as const;

const levels: [Mastery, string][] = [
  ['new', '未学'], ['practicing', '练习中'], ['familiar', '已熟悉'], ['mastered', '已掌握'],
];

const sourceLabels: Record<string, string> = {
  knowledge_paraphrase: '知识转述', original_narrative: '原创叙事', excerpt: '原文摘录', original_excerpt: '原文摘录',
};

function clock(seconds: number) {
  const whole = Math.floor(Math.max(0, seconds));
  return Math.floor(whole / 60) + ':' + String(whole % 60).padStart(2, '0');
}

function MarkdownText({ text }: { text: string }) {
  return <div className="study-markdown"><Markdown skipHtml>{text}</Markdown></div>;
}

function JapaneseWithFurigana({ text, annotations, visible, offset = 0 }:
  { text: string; annotations?: FuriganaAnnotation[]; visible: boolean; offset?: number }) {
  if (!visible || !annotations?.length) return <>{text}</>;
  const chars = Array.from(text);
  const relevant = annotations.filter(value => value.start >= offset && value.end <= offset + chars.length);
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (const annotation of relevant) {
    const start = annotation.start - offset;
    const end = annotation.end - offset;
    if (start < cursor || start < 0 || end > chars.length) continue;
    if (start > cursor) parts.push(chars.slice(cursor, start).join(''));
    parts.push(<ruby key={annotation.start}>{chars.slice(start, end).join('')}<rt>{annotation.reading}</rt></ruby>);
    cursor = end;
  }
  if (cursor < chars.length) parts.push(chars.slice(cursor).join(''));
  return <>{parts}</>;
}

function FuriganaToggle({ visible, onChange }: { visible: boolean; onChange: () => void }) {
  return <Button variant="quiet" className="study-furigana-toggle" aria-label="汉字注音" aria-pressed={visible}
    onClick={onChange}><Languages size={16} />注音 {visible ? '开' : '关'}</Button>;
}

function Details({ title, open, children }: { title: string; open: boolean; children: React.ReactNode }) {
  return <details className="study-details" open={open}><summary>{title}</summary><div>{children}</div></details>;
}

function TermList({ terms }: { terms: StudyExpression[] }) {
  return <dl className="study-terms">
    {terms.map((term, index) => <div key={term.text + ':' + index}>
      <dt lang="ja">{term.text}</dt>
      {(term.explanationZh || term.usageZh || term.examples) && <dd>
        {term.explanationZh && <MarkdownText text={term.explanationZh} />}
        {term.usageZh && <MarkdownText text={term.usageZh} />}
        {term.examples && <MarkdownText text={term.examples} />}
      </dd>}
    </div>)}
  </dl>;
}

function sourceUrl(value: string | undefined) {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : undefined;
  } catch { return undefined; }
}

function StudyNotes({ item, expanded }: { item: StudyItem; expanded: boolean }) {
  const { segment, batch } = item;
  const details = segment.studyDetails;
  const { grammar, fixed } = expressionGroups(segment);
  const source = details?.source;
  const type = source?.type ?? segment.sourceType;
  const link = sourceUrl(source?.url);
  return <div className="study-notes">
    {segment.zh && <Details title="中文译文" open={expanded}><MarkdownText text={segment.zh} /></Details>}
    {(details?.knowledgeAnchorZh || !!segment.anchors?.length) && <Details title="知识锚点" open={expanded}>
      {details?.knowledgeAnchorZh && <MarkdownText text={details.knowledgeAnchorZh} />}
      {!!segment.anchors?.length && <ul className="study-tags" aria-label="知识索引">
        {segment.anchors.map(anchor => <li key={anchor} lang="ja">{anchor}</li>)}
      </ul>}
    </Details>}
    {(!!grammar.length || details?.grammarNotesZh || details?.explanationZh) && <Details title="重点语法与表达" open={expanded}>
      {!!grammar.length && <TermList terms={grammar} />}
      {details?.grammarNotesZh && <MarkdownText text={details.grammarNotesZh} />}
      {details?.explanationZh && <MarkdownText text={details.explanationZh} />}
    </Details>}
    {!!fixed.length && <Details title="词汇及固定搭配" open={expanded}><TermList terms={fixed} /></Details>}
    <Details title="补充说明与出处" open={false}>
      {details?.notesZh && <MarkdownText text={details.notesZh} />}
      {segment.sourceNote && <MarkdownText text={segment.sourceNote} />}
      <dl className="study-provenance">
        {type && <div><dt>来源类型</dt><dd>{sourceLabels[type] ?? type}</dd></div>}
        {source?.author && <div><dt>作者</dt><dd lang="ja">{source.author}</dd></div>}
        {source?.work && <div><dt>作品</dt><dd lang="ja">{source.work}</dd></div>}
        {source?.year !== undefined && <div><dt>年代</dt><dd>{source.year}</dd></div>}
        {source?.locator && <div><dt>出处</dt><dd>{source.locator}</dd></div>}
        {source?.url && <div><dt>资料链接</dt><dd>{link ? <a href={link} target="_blank" rel="noreferrer">打开原文来源</a> : source.url}</dd></div>}
        {(batch.audioSource || batch.originalAudioFilename) && <div><dt>音源</dt>
          <dd>{[batch.audioSource, batch.originalAudioFilename].filter(Boolean).join(' · ')}</dd></div>}
      </dl>
    </Details>
  </div>;
}

function audioClip(paragraph: Clip, sentence: SentenceTiming | undefined): Clip {
  return sentence ? { startSec: sentence.playStartSec, endSec: sentence.playEndSec } : paragraph;
}

function JapaneseText({ item, sentences, position, jump, furiganaVisible }:
  { item: StudyItem; sentences: SentenceTiming[]; position: number; jump: (index: number) => void; furiganaVisible: boolean }) {
  if (!sentences.length) return <div className="study-japanese" lang="ja">
    <JapaneseWithFurigana text={item.segment.ja} annotations={item.segment.furigana} visible={furiganaVisible} />
  </div>;
  const text = Array.from(item.segment.ja);
  return <p className="study-japanese" lang="ja">
    {sentences.map((sentence, index) => <Fragment key={sentence.charStart}>
      <JapaneseWithFurigana text={text.slice(index ? sentences[index - 1].charEnd : 0, sentence.charStart).join('')}
        annotations={item.segment.furigana} visible={furiganaVisible} offset={index ? sentences[index - 1].charEnd : 0} />
      <button type="button" className="study-sentence"
        aria-label={sentenceText(item.segment, sentence)}
        data-current={position >= sentence.startSec && position < sentence.endSec ? 'true' : undefined}
        title={'播放第 ' + (index + 1) + ' 句'} onClick={() => jump(index)}>
        <JapaneseWithFurigana text={sentenceText(item.segment, sentence)} annotations={item.segment.furigana}
          visible={furiganaVisible} offset={sentence.charStart} />
      </button>
    </Fragment>)}
    <JapaneseWithFurigana text={text.slice(sentences[sentences.length - 1].charEnd).join('')}
      annotations={item.segment.furigana} visible={furiganaVisible} offset={sentences[sentences.length - 1].charEnd} />
  </p>;
}

interface MaterialProps {
  item: StudyItem;
  mode: StudyMode;
  progress: StudyProgress;
  update: (patch: Partial<Omit<StudyProgress, 'key'>>) => void;
  onMode: (mode: StudyMode) => void;
  onBack: () => void;
  previous?: () => void;
  next?: () => void;
  queuePosition: number;
  queueSize: number;
}

export function StudyMaterial({ item, mode, progress, update, onMode, onBack, previous, next, queuePosition, queueSize }: MaterialProps) {
  const { segment, batch } = item;
  const sentences = segment.timeline?.sentences ?? [];
  const paragraph = segment.timeline ?? segment;
  const [sentenceIndex, setSentenceIndex] = useState<number | null>(
    typeof progress.sentence === 'number' && sentences[progress.sentence] ? progress.sentence : null);
  const [speed, setSpeed] = useState(1);
  const [reciteVisible, setReciteVisible] = useState(false);
  const [url, setUrl] = useState(typeof item.audio === 'string' ? item.audio : '');
  const sentence = sentenceIndex === null ? undefined : sentences[sentenceIndex];
  const clip = audioClip(paragraph, sentence);
  const player = useStudyAudio(clip, progress.position, seconds => update({ position: seconds }));
  const attemptKey = sentenceIndex === null ? 'paragraph' : 'sentence-' + sentenceIndex;
  const attempt = progress.attempts?.[attemptKey] ?? emptyAttempt;
  const dictating = mode === 'dictation';
  const answerVisible = !!attempt.revealed || attempt.submitted !== undefined;
  const hasFurigana = !!(segment.titleFurigana?.length || segment.furigana?.length);
  const furiganaVisible = progress.furiganaVisible ?? true;
  const showTitle = !dictating || answerVisible;
  const showOriginal = mode === 'learn' || mode === 'shadow' || (mode === 'recite' && reciteVisible);
  const elapsed = Math.min(clip.endSec - clip.startSec, Math.max(0, player.position - clip.startSec));
  const answer = sentence ? sentenceText(segment, sentence) : segment.ja;
  const matched = attempt.submitted !== undefined && comparableDictation(attempt.submitted) === comparableDictation(answer);
  const loopRepeats = progress.loopRepeats ?? null;
  const loopIntervalSec = progress.loopIntervalSec ?? 0;

  function updateLoop(repeats: number | null, intervalSec: number) {
    update({ loopRepeats: repeats, loopIntervalSec: intervalSec });
    player.setLoop(player.loopActive, repeats, intervalSec);
  }

  useEffect(() => {
    if (typeof item.audio === 'string') { setUrl(item.audio); return; }
    const address = URL.createObjectURL(item.audio);
    setUrl(address);
    return () => URL.revokeObjectURL(address);
  }, [item.audio]);

  function chooseSentence(index: number | null, autoplay = false) {
    setSentenceIndex(index);
    update({ sentence: index });
    player.setClip(audioClip(paragraph, index === null ? undefined : sentences[index]), autoplay);
  }

  function changeAttempt(value: DictationAttempt) {
    update({ attempts: { ...progress.attempts, [attemptKey]: value } });
  }

  function navigate(action: (() => void) | undefined) {
    if (!action) return;
    player.pause();
    action();
  }

  return <article className="study-material">
    <div className="study-material-toolbar">
      <Button className="study-back" variant="quiet" onClick={() => navigate(onBack)}><ArrowLeft size={17} />材料库</Button>
      <div className="study-queue" aria-label="训练集合位置">
        <Button aria-label="上一条材料" className="icon-button" disabled={!previous} onClick={() => navigate(previous)}><ChevronLeft size={18} /></Button>
        <span>{queuePosition + 1} / {queueSize}</span>
        <Button aria-label="下一条材料" className="icon-button" disabled={!next} onClick={() => navigate(next)}><ChevronRight size={18} /></Button>
      </div>
    </div>

    <header className="study-material-header">
      <div>
        <p>{showTitle ? [segment.theme ?? batch.theme, segment.category, segment.id].join(' · ') : '听写训练'}</p>
        <h1 lang={showTitle ? 'ja' : undefined} aria-label={showTitle ? segment.title : '材料 ' + segment.id}>{showTitle
          ? <JapaneseWithFurigana text={segment.title} annotations={segment.titleFurigana} visible={furiganaVisible} />
          : '材料 ' + segment.id}</h1>
      </div>
      <div className="study-personal">
        <Button className="study-favorite" aria-pressed={!!progress.favorite} onClick={() => update({ favorite: !progress.favorite })}>
          <Star size={17} fill={progress.favorite ? 'currentColor' : 'none'} />{progress.favorite ? '已收藏' : '收藏'}
        </Button>
        <label>熟练度<select value={progress.mastery ?? 'new'}
          onChange={event => update({ mastery: event.currentTarget.value as Mastery })}>
          {levels.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
      </div>
    </header>
    <Segments label="材料模式" items={modes} selected={mode} onChange={value => {
      if (value === mode) return;
      player.pause();
      setReciteVisible(false);
      onMode(value);
    }} />

    <section className="study-deck" aria-label="音频播放">
      <audio {...player.elementProps} src={url || undefined} preload="metadata" hidden />
      <div className="study-playline">
        <Button variant="primary" onClick={player.playing ? player.pause : player.play} disabled={!url}>
          {player.playing ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}{player.playing ? '暂停' : '播放'}
        </Button>
        <Button aria-label="从头重播" title="从头重播" className="icon-button" disabled={!url} onClick={() => {
          player.seek(clip.startSec);
          player.play();
        }}><RotateCcw size={17} /></Button>
        <Button className="study-loop" aria-pressed={player.loopActive} onClick={() => {
          player.setLoop(!player.loopActive, loopRepeats, loopIntervalSec);
        }}><Repeat2 size={17} />循环</Button>
        <div className="study-loop-options">
          <label>循环次数<select aria-label="循环次数" value={loopRepeats === null ? 'unlimited' : String(loopRepeats)}
            onChange={event => {
              const value = event.currentTarget.value;
              updateLoop(value === 'unlimited' ? null : Number(value), loopIntervalSec);
            }}>
            <option value="unlimited">不限</option>
            {[1, 2, 3, 5, 10].map(count => <option key={count} value={count}>额外 {count} 次</option>)}
          </select></label>
          <label>循环间隔<select aria-label="循环间隔" value={loopIntervalSec} onChange={event => {
            updateLoop(loopRepeats, Number(event.currentTarget.value));
          }}>
            {[0, 0.5, 1, 2, 3, 5, 10].map(seconds =>
              <option key={seconds} value={seconds}>{seconds === 0 ? '无间隔' : seconds + ' 秒'}</option>)}
          </select></label>
        </div>
        <label>速度<select value={speed} onChange={event => {
          const value = Number(event.currentTarget.value);
          setSpeed(value);
          player.setSpeed(value);
        }}>
          {[.6, .75, .9, 1, 1.1, 1.25, 1.5].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
        </select></label>
      </div>
      <div className="study-scrub">
        <span>{clock(elapsed)}</span>
        <input type="range" aria-label="播放位置" aria-valuetext={clock(elapsed)}
          min={0} max={clip.endSec - clip.startSec} step={.02} value={elapsed}
          onChange={event => player.seek(clip.startSec + Number(event.currentTarget.value))} />
        <span>{clock(clip.endSec - clip.startSec)}</span>
      </div>
      {!!sentences.length && <div className="study-sentence-controls" role="group" aria-label="段落和句子">
        <label>范围<select aria-label="播放范围" value={sentenceIndex ?? 'all'} onChange={event => {
          const value = event.currentTarget.value;
          chooseSentence(value === 'all' ? null : Number(value));
        }}>
          <option value="all">整段</option>
          {sentences.map((value, index) => <option value={index} key={value.charStart}>第 {index + 1} 句</option>)}
        </select></label>
        {sentenceIndex !== null && <>
          <Button aria-label="上一句" className="icon-button" disabled={sentenceIndex === 0}
            onClick={() => chooseSentence(sentenceIndex - 1)}><ChevronLeft size={17} /></Button>
          <Button aria-label="下一句" className="icon-button" disabled={sentenceIndex === sentences.length - 1}
            onClick={() => chooseSentence(sentenceIndex + 1)}><ChevronRight size={17} /></Button>
        </>}
      </div>}
      {player.error && <Message error>{player.error}</Message>}
    </section>

    {mode === 'recite' && <div className="study-recite">
      <Button variant="primary" aria-pressed={reciteVisible} onClick={() => setReciteVisible(!reciteVisible)}>
        {reciteVisible ? '隐藏原文' : '检查原文'}
      </Button>
    </div>}
    {showOriginal && <section className="study-reading" aria-label="日语原文">
      <div className="study-reading-header"><h2>日语原文</h2>
        {hasFurigana && <FuriganaToggle visible={furiganaVisible} onChange={() => update({ furiganaVisible: !furiganaVisible })} />}
      </div>
      <JapaneseText item={item} sentences={sentences} position={player.position} furiganaVisible={furiganaVisible}
        jump={index => chooseSentence(index, true)} />
    </section>}

    {dictating && <section className="study-reading study-dictation" aria-label="听写作答">
      <label htmlFor="study-draft">听写答案 {sentenceIndex === null ? '· 整段' : '· 第 ' + (sentenceIndex + 1) + ' 句'}</label>
      <textarea id="study-draft" lang="ja" autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        rows={sentence ? 3 : 5} maxLength={12000} value={attempt.draft} onChange={event => {
          changeAttempt({ ...attempt, draft: event.currentTarget.value });
        }} />
      <div className="study-dictation-actions">
        <Button variant="primary" disabled={!attempt.draft.trim() || attempt.draft === attempt.submitted}
          onClick={() => changeAttempt({ ...attempt, submitted: attempt.draft, revealed: true })}>提交答案</Button>
        {!answerVisible && <Button onClick={() => changeAttempt({ ...attempt, peeked: true, revealed: true })}>查看答案</Button>}
        {answerVisible && <Button variant="quiet" onClick={() => changeAttempt({ ...emptyAttempt })}>重新听写</Button>}
      </div>
      {answerVisible && <div className="study-answer">
        <p role="status">{attempt.submitted === undefined ? '已查看答案'
          : (matched ? '和原文一致' : '和原文有出入，请对照原文') + (attempt.peeked ? ' · 提交前已查看答案' : '')}</p>
        <div className="study-answer-heading"><h2>{sentenceIndex === null ? '日语原文' : '本句原文'}</h2>
          {hasFurigana && <FuriganaToggle visible={furiganaVisible} onChange={() => update({ furiganaVisible: !furiganaVisible })} />}
        </div>
        <div className="study-japanese" lang="ja"><JapaneseWithFurigana text={answer} annotations={segment.furigana}
          visible={furiganaVisible} offset={sentence?.charStart ?? 0} /></div>
      </div>}
    </section>}
    {(!dictating || answerVisible) && <StudyNotes key={mode} item={item} expanded={mode === 'learn'} />}
  </article>;
}
