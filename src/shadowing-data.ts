export interface StudyPlayback {
  totalPlays: number | null;
  intervalSec: number;
  speed: number;
  continuous: boolean;
}

export type StudyMode = 'shadow' | 'recite' | 'dictation';
export type Mastery = 'new' | 'practicing' | 'familiar' | 'mastered';

export interface StudyExpression {
  text: string;
  explanationZh?: string;
  usageZh?: string;
  examples?: string;
  kind?: 'grammar' | 'expression' | 'collocation' | 'vocabulary';
}

export interface StudySource {
  type?: string;
  author?: string;
  work?: string;
  year?: number | string;
  locator?: string;
  url?: string;
}

export interface StudyDetails {
  knowledgeAnchorZh?: string;
  expressions?: StudyExpression[];
  grammar?: StudyExpression[];
  collocations?: StudyExpression[];
  vocabulary?: StudyExpression[];
  grammarNotesZh?: string;
  explanationZh?: string;
  notesZh?: string;
  source?: StudySource;
}

export interface FuriganaAnnotation {
  start: number;
  end: number;
  reading: string;
}

export interface Clip {
  startSec: number;
  endSec: number;
}

export interface TextTiming extends Clip {
  charStart: number;
  charEnd: number;
}

export interface SentenceTiming extends TextTiming {
  playStartSec: number;
  playEndSec: number;
}

interface ParagraphTiming extends Clip {
  method: 'qwen3+ffmpeg' | 'ffmpeg';
  voiceStartSec?: number;
  voiceEndSec?: number;
  sentences: SentenceTiming[];
  units?: (TextTiming & { flags?: string[] })[];
}

export interface StudySegment extends Clip {
  id: string;
  title: string;
  titleFurigana?: FuriganaAnnotation[];
  ja: string;
  furigana?: FuriganaAnnotation[];
  zh?: string;
  category: string;
  theme?: string;
  isCore?: boolean;
  anchors?: string[];
  expressions?: string[];
  tags?: string[];
  sourceType?: string;
  sourceNote?: string;
  studyDetails?: StudyDetails;
  timeline?: ParagraphTiming;
}

export interface StudyBatch {
  format: 'shadowing-test-fixture' | 'katakana-shadowing-batch';
  version: 1;
  batchId: string;
  title: string;
  theme: string;
  audio: string;
  originalAudioFilename?: string;
  audioSource?: string;
  audioSha256?: string;
  durationSec: number;
  alignment?: unknown;
  segments: StudySegment[];
}

export interface LocalStudyBatch {
  manifest: StudyBatch;
  audio: Blob;
  ja?: string;
  zh?: string;
}

export interface StudyItem {
  key: string;
  batch: StudyBatch;
  segment: StudySegment;
  audio: string | Blob;
}

export interface DictationAttempt {
  draft: string;
  submitted?: string;
  revealed?: boolean;
  peeked?: boolean;
}

export interface StudyProgress {
  key: string;
  favorite?: boolean;
  mastery?: Mastery;
  position?: number;
  sentence?: number | null;
  loopRepeats?: number | null;
  loopIntervalSec?: number;
  furiganaVisible?: boolean;
  attempts?: Record<string, DictationAttempt>;
}

export interface ReviewCollection {
  id: string;
  name: string;
  keys: string[];
}

export interface StudySelection {
  key: string;
  mode: StudyMode;
  queue?: string[];
  playback?: StudyPlayback;
}

export type StoredStudySelection = Omit<StudySelection, 'mode' | 'playback'> & {
  mode: StudyMode | 'learn';
  playback?: StudyPlayback | (Omit<StudyPlayback, 'totalPlays'> & { repeats: number | null });
};

export function migrateRepeatCount(repeats?: number | null) {
  return repeats === null ? null : Math.max(1, Math.min(10, repeats ?? 1));
}

export function restoreStudySelection({ mode, playback, ...selection }: StoredStudySelection): StudySelection {
  if (playback && 'repeats' in playback) {
    const { repeats, ...settings } = playback;
    playback = { ...settings, totalPlays: migrateRepeatCount(repeats) };
  }
  return { ...selection, mode: mode === 'learn' ? 'shadow' : mode, playback };
}

export const emptyAttempt: DictationAttempt = { draft: '' };

const batchId = /^[A-Za-z0-9_-]{1,80}$/u;
const audioName = /^[A-Za-z0-9_.-]{1,100}\.mp3$/iu;
const segmentId = /^[A-Za-z0-9_-]{1,100}$/u;

function object(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function optionalString(value: unknown) {
  return value === undefined || typeof value === 'string';
}

function optionalStrings(value: unknown) {
  return value === undefined || (Array.isArray(value) && value.every(nonempty));
}

function validExpressions(value: unknown) {
  return value === undefined || (Array.isArray(value) && value.every(expression =>
    object(expression) && nonempty(expression.text) &&
    ['explanationZh', 'usageZh', 'examples', 'kind'].every(key => optionalString(expression[key]))));
}

function validDetails(value: unknown) {
  if (value === undefined) return true;
  if (!object(value)) return false;
  for (const key of ['knowledgeAnchorZh', 'grammarNotesZh', 'explanationZh', 'notesZh'])
    if (!optionalString(value[key])) return false;
  for (const key of ['expressions', 'grammar', 'collocations', 'vocabulary'])
    if (!validExpressions(value[key])) return false;
  const source = value.source;
  return source === undefined || (object(source) &&
    ['type', 'author', 'work', 'locator', 'url'].every(key => optionalString(source[key])) &&
    (optionalString(source.year) || Number.isFinite(source.year)));
}

function isClip(value: unknown, duration: number): value is Clip {
  if (!object(value)) return false;
  const { startSec, endSec } = value;
  return typeof startSec === 'number' && typeof endSec === 'number' &&
    startSec >= 0 && endSec > startSec && endSec <= duration + .002;
}

function isTextTiming(value: unknown, length: number, clip: Clip): value is TextTiming {
  return isClip(value, clip.endSec) && value.startSec >= clip.startSec - .002 &&
    'charStart' in value && typeof value.charStart === 'number' && Number.isInteger(value.charStart) &&
    'charEnd' in value && typeof value.charEnd === 'number' && Number.isInteger(value.charEnd) &&
    value.charStart >= 0 && value.charEnd > value.charStart && value.charEnd <= length;
}

function validTimeline(value: unknown, length: number, duration: number) {
  if (value === undefined) return true;
  if (!isClip(value, duration) || !('sentences' in value) || !Array.isArray(value.sentences)) return false;
  let charEnd = 0;
  let timeEnd = value.startSec;
  for (const sentence of value.sentences) {
    if (!isTextTiming(sentence, length, value) ||
      !('playStartSec' in sentence) || typeof sentence.playStartSec !== 'number' ||
      !('playEndSec' in sentence) || typeof sentence.playEndSec !== 'number' ||
      sentence.charStart < charEnd || sentence.playStartSec < timeEnd - .002 ||
      sentence.playStartSec > sentence.startSec + .002 || sentence.playEndSec < sentence.endSec - .002 ||
      sentence.playEndSec > value.endSec + .002) return false;
    charEnd = sentence.charEnd;
    timeEnd = sentence.playEndSec;
  }
  return true;
}

function validFurigana(value: unknown, text: string) {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const chars = Array.from(text);
  let previousEnd = 0;
  for (const annotation of value) {
    if (!object(annotation) || typeof annotation.start !== 'number' || typeof annotation.end !== 'number' ||
      !Number.isInteger(annotation.start) || !Number.isInteger(annotation.end) ||
      !nonempty(annotation.reading) || !/^[ぁ-ゖゔー]+$/u.test(annotation.reading) ||
      annotation.start < previousEnd || annotation.start < 0 || annotation.end <= annotation.start ||
      annotation.end > chars.length || !/[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々]/u.test(
        chars.slice(annotation.start, annotation.end).join(''))) return false;
    previousEnd = annotation.end;
  }
  return true;
}

function validSegment(value: unknown, duration: number): value is StudySegment {
  if (!object(value) || !nonempty(value.id) || !segmentId.test(value.id) ||
      !nonempty(value.title) || !nonempty(value.ja) || !nonempty(value.category) ||
      !isClip(value, duration)) return false;
  return ['zh', 'theme', 'sourceType', 'sourceNote'].every(key => optionalString(value[key])) &&
    ['anchors', 'expressions', 'tags'].every(key => optionalStrings(value[key])) &&
    validDetails(value.studyDetails) && validTimeline(value.timeline, Array.from(value.ja).length, duration) &&
    validFurigana(value.titleFurigana, value.title) && validFurigana(value.furigana, value.ja);
}

export function parseStudyBatch(value: unknown): StudyBatch {
  if (!object(value) || value.version !== 1 ||
      (value.format !== 'shadowing-test-fixture' && value.format !== 'katakana-shadowing-batch') ||
      !nonempty(value.batchId) || !batchId.test(value.batchId) || !nonempty(value.audio) || !audioName.test(value.audio) ||
      !nonempty(value.title) || !nonempty(value.theme) || !optionalString(value.audioSource) ||
      !optionalString(value.originalAudioFilename) || !optionalString(value.audioSha256) || typeof value.durationSec !== 'number' ||
      !Number.isFinite(value.durationSec) || value.durationSec <= 0 || !Array.isArray(value.segments) ||
      !value.segments.length || value.segments.length > 500) throw new Error('无法读取材料批次格式。');
  const duration = value.durationSec;
  let previousEnd = 0;
  const ids = new Set<string>();
  for (const segment of value.segments) {
    if (!validSegment(segment, duration) || ids.has(segment.id) || segment.startSec < previousEnd)
      throw new Error(value.batchId + ' 包含重复条目、无效详情或不连续的播放时间。');
    ids.add(segment.id);
    previousEnd = segment.endSec;
  }
  return value as unknown as StudyBatch;
}

async function publicJson(url: URL): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法加载内置材料，请检查网络后重试。');
  return response.json();
}

export async function loadBundledStudy(): Promise<StudyItem[]> {
  const root = new URL('shadowing/', new URL(import.meta.env.BASE_URL, document.baseURI));
  const catalog = await publicJson(new URL('catalog.json', root));
  if (!object(catalog) || catalog.format !== 'katakana-shadowing' || catalog.version !== 1 ||
      !Array.isArray(catalog.batches) || !catalog.batches.length ||
      !catalog.batches.every(id => typeof id === 'string' && batchId.test(id)))
    throw new Error('内置材料目录不可读。');
  const batches = await Promise.all(catalog.batches.map(async (id: string) => {
    const folder = new URL(id + '/', root);
    const batch = parseStudyBatch(await publicJson(new URL('manifest.json', folder)));
    if (batch.batchId !== id) throw new Error('内置材料的批次编号不一致。');
    return studyItems(batch, new URL(batch.audio, folder).href);
  }));
  return batches.flat();
}

export function studyScope(segment: StudySegment, index: number | null | undefined) {
  if (typeof index === 'number') {
    const sentence = segment.timeline?.sentences[index];
    if (sentence) return { index, sentence, clip: { startSec: sentence.playStartSec, endSec: sentence.playEndSec } };
  }
  return { index: null, sentence: undefined, clip: segment.timeline ?? segment };
}

export function studyItems(batch: StudyBatch, audio: StudyItem['audio']): StudyItem[] {
  return batch.segments.map(segment => ({ key: batch.batchId + '/' + segment.id, batch, segment, audio }));
}

export function expressionGroups(segment: StudySegment) {
  const details = segment.studyDetails;
  const tags = new Set(segment.expressions ?? []);
  const expressions: StudyExpression[] = (details?.expressions ?? []).map(term => ({
    ...term, kind: term.kind ?? (tags.has(term.text) ? 'grammar' : 'expression'),
  }));
  for (const [terms, kind] of [
    [details?.grammar, 'grammar'], [details?.collocations, 'collocation'], [details?.vocabulary, 'vocabulary'],
  ] as const) {
    for (const term of terms ?? []) expressions.push({ ...term, kind });
  }
  const known = new Set(expressions.map(term => term.text));
  for (const text of tags) if (!known.has(text)) expressions.push({ text, kind: 'grammar' });
  return {
    grammar: expressions.filter(term => term.kind === 'grammar'),
    fixed: expressions.filter(term => term.kind !== 'grammar'),
  };
}

export function searchKey(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase().replace(/[〜～~]/gu, '').replace(/\s+/gu, '');
}

export function matchesStudy(item: StudyItem, query: string, expressionOnly: boolean) {
  const terms = query.trim().split(/\s+/u).map(searchKey).filter(Boolean);
  if (!terms.length) return true;
  const { segment, batch } = item;
  const details = segment.studyDetails;
  const groups = expressionGroups(segment);
  const expressions = [...groups.grammar, ...groups.fixed];
  const tokens: (string | number | undefined)[] = [...expressions.map(value => value.text)];
  if (!expressionOnly) {
    tokens.push(segment.id, batch.batchId, segment.title, segment.ja, segment.zh, batch.title,
      segment.theme ?? batch.theme, segment.category, segment.sourceType, segment.sourceNote,
      ...(segment.tags ?? []), ...(segment.anchors ?? []), details?.knowledgeAnchorZh, details?.explanationZh,
      details?.grammarNotesZh, details?.notesZh, ...Object.values(details?.source ?? {}),
      ...expressions.flatMap(term => [term.explanationZh, term.usageZh, term.examples]));
  }
  const index = tokens.filter(value => value !== undefined).map(value => searchKey(String(value)));
  return terms.every(term => index.some(value => value.includes(term)));
}

export function sentenceText(segment: StudySegment, sentence: SentenceTiming) {
  return Array.from(segment.ja).slice(sentence.charStart, sentence.charEnd).join('');
}

export function comparableDictation(value: string) {
  return value.normalize('NFKC').replace(/[\p{P}\p{Z}\s]/gu, '');
}
