import type { SpeechSetting } from './model';

export const SPEECH_LABELS: Record<SpeechSetting, string> = {
  flashAutoSpeech: '超时后自动发音',
  flowAutoSpeech: '双击查看词义时自动发音',
};

let playback: { owner: object; speech: SpeechSynthesisUtterance } | undefined;

export function primeSpeech() {
  window.speechSynthesis?.getVoices();
}

export function stopSpeech(owner?: object) {
  if (!playback || (owner && playback.owner !== owner)) return;
  playback = undefined;
  window.speechSynthesis.cancel();
}

export function speakText(owner: object, text: string, language: 'ja' | 'en', localOnly: boolean,
  notify: (issue: string) => void) {
  const engine = window.speechSynthesis;
  if (!engine || typeof SpeechSynthesisUtterance === 'undefined') {
    notify('当前浏览器无法播放发音。');
    return;
  }
  const label = language === 'ja' ? '日语' : '英语';
  const preferred = language === 'ja' ? 'ja-jp' : 'en-us';
  const voices = engine.getVoices().filter(voice =>
    voice.lang.toLowerCase().split(/[-_]/u)[0] === language && (!localOnly || voice.localService));
  const voice = voices.find(item => item.localService && item.lang.toLowerCase() === preferred) ??
    voices.find(item => item.localService) ?? voices.find(item => item.lang.toLowerCase() === preferred) ?? voices[0];
  if (!voice) {
    notify('当前设备没有可用的' + (localOnly ? '本地' : '') + label + '语音。');
    return;
  }
  notify('');
  if (playback) stopSpeech();
  else engine.cancel();
  const speech = new SpeechSynthesisUtterance(text);
  speech.voice = voice;
  speech.lang = voice.lang;
  playback = { owner, speech };
  speech.onend = () => { if (playback?.speech === speech) playback = undefined; };
  speech.onerror = ({ error }) => {
    if (playback?.speech !== speech) return;
    playback = undefined;
    if (error !== 'canceled' && error !== 'interrupted') notify(label + '发音失败，请检查系统语音并重试。');
  };
  try { engine.speak(speech); }
  catch {
    playback = undefined;
    notify(label + '发音失败，请检查系统语音并重试。');
  }
}
