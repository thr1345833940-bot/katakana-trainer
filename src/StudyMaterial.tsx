import { Fragment, useEffect, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Languages, Pause, Play, RotateCcw, SlidersHorizontal, Star } from 'lucide-react';
import Markdown from 'react-markdown';
import { Button, Message, Segments } from './ui';
import type { useStudyAudio } from './shadowing-audio';
import {
  comparableDictation, emptyAttempt, expressionGroups, sentenceText,
  type DictationAttempt, type FuriganaAnnotation, type Mastery, type SentenceTiming, type StudyExpression,
  type StudyItem, type StudyMode, type StudyPlayback, type StudyProgress, type studyScope,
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

function JapaneseText({ item, sentences, position, selectedSentence, jump, furiganaVisible }:
  { item: StudyItem; sentences: SentenceTiming[]; position: number; selectedSentence?: number | null;
    jump: (index: number) => void; furiganaVisible: boolean }) {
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
        aria-pressed={selectedSentence === undefined ? undefined : selectedSentence === index}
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
  scope: ReturnType<typeof studyScope>;
  player: ReturnType<typeof useStudyAudio>;
  settings: StudyPlayback;
  changePlayback: (settings: StudyPlayback) => void;
  chooseSentence: (index: number | null, autoplay?: boolean) => void;
  pickingSentence: boolean;
  changeShadowScope: (range: 'all' | 'single') => void;
  update: (patch: Partial<Omit<StudyProgress, 'key'>>) => void;
  onMode: (mode: StudyMode) => void;
  onBack: () => void;
  previous?: () => void;
  next?: () => void;
  queuePosition: number;
  queueSize: number;
  saveError: string;
}

export function StudyMaterial({
  item, mode, progress, scope, player, settings, changePlayback, chooseSentence, update,
  pickingSentence, changeShadowScope, onMode, onBack, previous, next, queuePosition, queueSize, saveError,
}: MaterialProps) {
  const { segment, batch } = item;
  const sentences = segment.timeline?.sentences ?? [];
  const { sentence, clip, index: sentenceIndex } = scope;
  const [reciteKey, setReciteKey] = useState<string>();
  const reciteVisible = mode === 'recite' && reciteKey === item.key;
  const [controlsOpen, setControlsOpen] = useState(false);
  useEffect(() => { setReciteKey(undefined); }, [item.key]);
  const attemptKey = sentenceIndex === null ? 'paragraph' : 'sentence-' + sentenceIndex;
  const attempt = progress.attempts?.[attemptKey] ?? emptyAttempt;
  const dictating = mode === 'dictation';
  const answerVisible = !!attempt.revealed || attempt.submitted !== undefined;
  const hasFurigana = !!(segment.titleFurigana?.length || segment.furigana?.length);
  const furiganaVisible = progress.furiganaVisible ?? true;
  const showTitle = !dictating || answerVisible;
  const showOriginal = mode === 'learn' || mode === 'shadow' || (mode === 'recite' && reciteVisible);
  const duration = clip.endSec - clip.startSec;
  const elapsed = Math.min(duration, Math.max(0, player.position - clip.startSec));
  const answer = sentence ? sentenceText(segment, sentence) : segment.ja;
  const matched = attempt.submitted !== undefined && comparableDictation(attempt.submitted) === comparableDictation(answer);

  function changeAttempt(value: DictationAttempt) {
    update({ attempts: { ...progress.attempts, [attemptKey]: value } });
  }

  return <article className="study-material">
    <div className="study-scroll" key={item.key}>
      <div className="study-content">
        <div className="study-material-toolbar">
          <Button className="study-back" variant="quiet" onClick={onBack}><ArrowLeft size={17} />材料库</Button>
          <span className="study-queue" aria-label="训练集合位置">{queuePosition + 1} / {queueSize}</span>
        </div>
        {saveError && <Message error>{saveError}</Message>}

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
          setReciteKey(undefined);
          onMode(value);
        }} />

        {mode === 'recite' && <div className="study-recite">
          <Button variant="primary" aria-pressed={reciteVisible} onClick={() => setReciteKey(reciteVisible ? undefined : item.key)}>
            {reciteVisible ? '隐藏原文' : '检查原文'}
          </Button>
        </div>}
        {showOriginal && <section className="study-reading" aria-label="日语原文">
          <div className="study-reading-header"><h2>日语原文</h2>
            {hasFurigana && <FuriganaToggle visible={furiganaVisible} onChange={() => update({ furiganaVisible: !furiganaVisible })} />}
          </div>
          <JapaneseText item={item} sentences={sentences} position={pickingSentence ? -1 : player.position}
            selectedSentence={mode === 'shadow' ? sentenceIndex : undefined} furiganaVisible={furiganaVisible}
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
      </div>
    </div>

    <section className="study-deck" aria-label="音频播放">
      <div className="study-deck-inner">
        {player.error && <Message error>{player.error}</Message>}
        {controlsOpen && <div id="study-playback-options" className="study-options">
          <label>循环间隔<select value={settings.intervalSec} onChange={event => {
            changePlayback({ ...settings, intervalSec: Number(event.currentTarget.value) });
          }}>
            {[0, .5, 1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(seconds =>
              <option key={seconds} value={seconds}>{seconds ? seconds + ' 秒' : '无间隔'}</option>)}
          </select></label>
          <label>速度<select value={settings.speed} onChange={event => {
            changePlayback({ ...settings, speed: Number(event.currentTarget.value) });
          }}>
            {[.6, .75, .9, 1, 1.1, 1.25, 1.5].map(rate => <option key={rate} value={rate}>{rate}×</option>)}
          </select></label>
          {!!sentences.length && (mode === 'shadow' ? <label>播放范围<select
            value={pickingSentence || sentenceIndex !== null ? 'single' : 'all'}
            onChange={event => changeShadowScope(event.currentTarget.value === 'single' ? 'single' : 'all')}>
            <option value="all">整段</option>
            <option value="single">单句</option>
          </select></label> : <div className="study-scope-options" role="group" aria-label="段落和句子">
            <label>播放范围<select value={sentenceIndex ?? 'all'} onChange={event => {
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
          </div>)}
          <div className="study-extra-controls">
            <label className="check-control"><input type="checkbox" checked={settings.continuous}
              onChange={event => changePlayback({ ...settings, continuous: event.currentTarget.checked })} />列表连播</label>
            <Button variant="quiet" disabled={pickingSentence} onClick={player.restart}><RotateCcw size={17} />从头重播</Button>
          </div>
        </div>}
        {pickingSentence ? <p className="study-playback-status" role="status">点击正文中的句子播放</p>
          : (player.waitSeconds > 0 || player.phase === 'starting') && <p className="study-playback-status"
          aria-live="off">{player.phase === 'starting' ? '正在准备音频…'
            : (player.phase === 'paused' ? '等待已暂停 · ' : '距离下一遍 ') + player.waitSeconds + ' 秒'}</p>}
        <div className="study-scrub">
          <span>{clock(elapsed)}</span>
          <input type="range" aria-label="播放位置" aria-valuetext={clock(elapsed)} disabled={pickingSentence}
            min={0} max={duration} step={.02} value={elapsed}
            onChange={event => player.seek(clip.startSec + Number(event.currentTarget.value))} />
          <span>{clock(duration)}</span>
        </div>
        <div className="study-playline">
          <Button aria-label="上一条材料" className="icon-button" disabled={!previous} onClick={previous}><ChevronLeft size={19} /></Button>
          <Button variant="primary" disabled={pickingSentence} onClick={player.active ? player.pause : player.play}>
            {player.active ? <Pause size={17} /> : <Play size={17} fill="currentColor" />}{player.active ? '暂停' : '播放'}
          </Button>
          <Button aria-label="下一条材料" className="icon-button" disabled={!next} onClick={next}><ChevronRight size={19} /></Button>
          <select className="study-repeat" aria-label="循环次数" title="循环次数"
            value={settings.repeats === null ? 'unlimited' : settings.repeats}
            onChange={event => {
              const value = event.currentTarget.value;
              changePlayback({ ...settings, repeats: value === 'unlimited' ? null : Number(value) });
            }}>
            <option value={0}>不循环</option>
            <option value="unlimited">不限循环</option>
            {[1, 2, 3, 5, 10].map(count => <option key={count} value={count}>额外 {count} 次</option>)}
          </select>
          <Button aria-label="播放设置" title="播放设置" className="icon-button" aria-expanded={controlsOpen}
            aria-controls={controlsOpen ? 'study-playback-options' : undefined}
            onClick={() => setControlsOpen(!controlsOpen)}><SlidersHorizontal size={17} /></Button>
        </div>
      </div>
    </section>
  </article>;
}
