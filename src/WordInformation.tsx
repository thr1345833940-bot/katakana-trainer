import { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import type { CustomWordDetails, WordDetails } from './model';
import { Button } from './ui';

const languages = new Intl.DisplayNames(['zh-CN'], { type: 'language' });
let activeSpeech: SpeechSynthesisUtterance | undefined;

function MeaningList({ meanings, language }: { meanings: string[]; language?: string }) {
  return <ul lang={language}>{meanings.map((meaning, index) => <li key={index}>
    {language === 'zh-CN' && meaning.endsWith(' [g]')
      ? <>{meaning.slice(0, -3)}<span className="generated-meaning" title="按技术语境补写">[g]</span></>
      : meaning}
  </li>)}</ul>;
}

export function WordInformation({ word, custom, publicEntry, expandEnglish, localOnly }: {
  word: string; custom?: CustomWordDetails; publicEntry?: WordDetails; expandEnglish: boolean; localOnly: boolean;
}) {
  const [speechIssue, setSpeechIssue] = useState('');
  const startedSpeech = useRef<SpeechSynthesisUtterance | undefined>(undefined);

  useEffect(() => {
    const engine = window.speechSynthesis;
    engine?.getVoices();
    const stop = () => {
      if (activeSpeech && startedSpeech.current === activeSpeech) {
        activeSpeech = undefined;
        engine.cancel();
      }
    };
    const visibility = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      stop();
    };
  }, []);

  function speak(text: string, language: 'ja' | 'en') {
    const engine = window.speechSynthesis;
    if (!engine || typeof SpeechSynthesisUtterance === 'undefined') {
      setSpeechIssue('当前浏览器无法播放发音。');
      return;
    }
    const preferred = language === 'ja' ? 'ja-jp' : 'en-us';
    const label = language === 'ja' ? '日语' : '英语';
    const voices = engine.getVoices().filter((voice) =>
      voice.lang.toLowerCase().split(/[-_]/u)[0] === language && (!localOnly || voice.localService));
    const voice = voices.find((item) => item.localService && item.lang.toLowerCase() === preferred) ??
      voices.find((item) => item.localService) ?? voices.find((item) => item.lang.toLowerCase() === preferred) ?? voices[0];
    if (!voice) {
      setSpeechIssue('当前设备没有可用的' + (localOnly ? '本地' : '') + label + '语音。');
      return;
    }

    setSpeechIssue('');
    activeSpeech = undefined;
    engine.cancel();
    const speech = new SpeechSynthesisUtterance(text);
    speech.voice = voice;
    speech.lang = voice.lang;
    startedSpeech.current = activeSpeech = speech;
    speech.onend = () => { if (activeSpeech === speech) activeSpeech = undefined; };
    speech.onerror = ({ error }) => {
      if (activeSpeech !== speech) return;
      activeSpeech = undefined;
      if (error !== 'canceled' && error !== 'interrupted') setSpeechIssue(label + '发音失败，请检查系统语音并重试。');
    };
    engine.speak(speech);
  }

  const category = publicEntry?.category;
  const hasCustomMeanings = !!custom?.meanings.length;
  const meanings = hasCustomMeanings ? custom.meanings : publicEntry?.chineseMeanings;
  const english = hasCustomMeanings ? undefined : publicEntry?.meanings;
  const isName = category === '人名' || category === '地名';
  const origins = custom?.origins.length ? custom.origins : publicEntry?.origins;
  const showEnglishInline = expandEnglish || isName || !meanings?.length;
  const englishContent = english?.length ? <>
    <MeaningList meanings={english.map((sense) => sense.join('；'))} language={isName ? undefined : 'en'} />
    {!isName && <Button variant="quiet" className="speech-button"
      onClick={() => speak(english.map((sense) => sense.join(', ')).join('. '), 'en')}>
      <Volume2 size={16} aria-hidden="true" /> 朗读英文释义
    </Button>}
  </> : null;
  return <>
    <div className="word-speech">
      <Button variant="quiet" className="speech-button" onClick={() => speak(word, 'ja')}>
        <Volume2 size={16} aria-hidden="true" /> 日语发音
      </Button>
      {speechIssue && <p className="speech-issue" role="status">{speechIssue}</p>}
    </div>
    <dl className="word-information">
      {meanings?.length ? <>
        <dt>{hasCustomMeanings ? '词义' : isName ? '中文名称与说明' : '中文释义'}</dt>
        <dd>
          <MeaningList meanings={meanings} language={hasCustomMeanings ? undefined : 'zh-CN'} />
          {englishContent && !showEnglishInline && <details className="english-meanings">
            <summary>英文释义</summary>
            {englishContent}
          </details>}
        </dd>
      </> : !englishContent && <>
        <dt>词义</dt><dd>暂无词义资料</dd>
      </>}
      {englishContent && showEnglishInline && <>
        <dt>{isName ? category + '原文' : '英文释义'}</dt>
        <dd>{englishContent}</dd>
      </>}
      {!!origins?.length && <>
        <dt>词源</dt>
        <dd><ul>{origins.map((origin, index) => {
          const englishOrigin = origin.language === 'en' || origin.language === 'eng';
          const original = origin.word;
          return <li key={index}>
            {origin.wasei ? '和制外来语（' + languages.of(origin.language) + '）' : languages.of(origin.language)}
            {original && <> · <span lang={englishOrigin ? 'en' : origin.language}>{original}</span></>}
            {origin.ipa && <> <span className="origin-ipa">{origin.ipa}</span></>}
            {origin.partial && '（部分词源）'}
            {englishOrigin && original && <Button variant="quiet" className="speech-button origin-speech"
              aria-label={'英语词源发音 ' + original} title="英语词源发音" onClick={() => speak(original, 'en')}>
              <Volume2 size={16} aria-hidden="true" />
            </Button>}
          </li>;
        })}</ul></dd>
      </>}
    </dl>
  </>;
}
