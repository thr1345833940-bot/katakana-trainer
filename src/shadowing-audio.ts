import { useEffect, useRef, useState } from 'react';
import type { Clip } from './shadowing-data';

function inside(value: number, clip: Clip) {
  return Number.isFinite(value) && value >= clip.startSec && value < clip.endSec;
}

export function useStudyAudio(initialClip: Clip, restored: number | undefined, save: (seconds: number) => void) {
  const element = useRef<HTMLAudioElement>(null);
  const clip = useRef(initialClip);
  const desired = useRef(restored !== undefined && inside(restored, initialClip) ? restored : initialClip.startSec);
  const latestSave = useRef(save);
  latestSave.current = save;
  const frame = useRef(0);
  const lastDraw = useRef(0);
  const lastSave = useRef(desired.current);
  const looping = useRef(false);
  const repeatLimit = useRef<number | null>(null);
  const repeatsRemaining = useRef<number | null>(null);
  const loopIntervalSec = useRef(0);
  const repeatTimer = useRef<number | undefined>(undefined);
  const [position, setPosition] = useState(desired.current);
  const [playing, setPlaying] = useState(false);
  const [loopActive, setLoopActive] = useState(false);
  const [error, setError] = useState('');

  function currentEnd(audio: HTMLAudioElement) {
    return Math.min(clip.current.endSec, Number.isFinite(audio.duration) ? audio.duration : Infinity);
  }

  function update(seconds: number, persist = false) {
    desired.current = seconds;
    setPosition(seconds);
    if (persist && lastSave.current !== seconds) {
      lastSave.current = seconds;
      latestSave.current(seconds);
    }
  }

  function seek(seconds: number) {
    window.clearTimeout(repeatTimer.current);
    repeatTimer.current = undefined;
    const audio = element.current;
    const end = audio ? currentEnd(audio) : clip.current.endSec;
    const bounded = Math.max(clip.current.startSec, Math.min(seconds, end));
    if (audio && audio.readyState >= 1) audio.currentTime = bounded;
    update(bounded, true);
  }

  function scheduleRepeat() {
    window.clearTimeout(repeatTimer.current);
    repeatTimer.current = window.setTimeout(() => {
      repeatTimer.current = undefined;
      if (!looping.current) return;
      seek(clip.current.startSec);
      play();
    }, loopIntervalSec.current * 1000);
  }

  function finishCycle() {
    const audio = element.current;
    if (!audio || repeatTimer.current !== undefined) return;
    if (!looping.current || repeatsRemaining.current === 0) {
      looping.current = false;
      setLoopActive(false);
      audio.pause();
      seek(currentEnd(audio));
      return;
    }

    if (repeatsRemaining.current !== null) repeatsRemaining.current -= 1;
    const end = currentEnd(audio);
    audio.pause();
    update(end, true);
    scheduleRepeat();
  }

  function tick(now: number, animate: boolean) {
    const audio = element.current;
    if (!audio || audio.readyState < 1) return;
    const end = currentEnd(audio);
    if (!audio.paused && audio.currentTime >= end - .015) {
      finishCycle();
    } else if (now - lastDraw.current >= 80) {
      lastDraw.current = now;
      const seconds = Math.max(clip.current.startSec, Math.min(audio.currentTime, end));
      update(seconds, Math.abs(lastSave.current - seconds) >= .85);
    }
    if (animate && !audio.paused) frame.current = requestAnimationFrame(time => tick(time, true));
  }

  function play() {
    const audio = element.current;
    if (!audio) return;
    window.clearTimeout(repeatTimer.current);
    repeatTimer.current = undefined;
    if (audio.error) audio.load();
    setError('');
    const start = clip.current.startSec;
    if (desired.current < start || desired.current >= currentEnd(audio) - .08) seek(start);
    else if (audio.readyState >= 1 && Math.abs(audio.currentTime - desired.current) > .08)
      audio.currentTime = desired.current;
    void audio.play().catch((reason: unknown) => {
      if (reason instanceof DOMException && reason.name === 'AbortError') return;
      setError('音频暂时无法播放，请重试。');
    });
  }

  function pause() {
    const audio = element.current;
    if (!audio) return;
    window.clearTimeout(repeatTimer.current);
    repeatTimer.current = undefined;
    audio.pause();
    // Persist even when a click unmounts the player before the native pause event.
    if (audio.readyState >= 1) {
      const time = Math.max(clip.current.startSec, Math.min(audio.currentTime, currentEnd(audio)));
      update(time, true);
    }
  }

  function setClip(next: Clip, autoplay = false) {
    const audio = element.current;
    window.clearTimeout(repeatTimer.current);
    repeatTimer.current = undefined;
    if (audio) audio.pause();
    clip.current = next;
    repeatsRemaining.current = repeatLimit.current;
    seek(next.startSec);
    if (autoplay) play();
  }

  function setLoop(enabled: boolean, repeats: number | null, intervalSec: number) {
    const waitingForRepeat = repeatTimer.current !== undefined;
    window.clearTimeout(repeatTimer.current);
    repeatTimer.current = undefined;
    repeatLimit.current = repeats;
    repeatsRemaining.current = repeats;
    loopIntervalSec.current = intervalSec;
    looping.current = enabled;
    setLoopActive(enabled);
    if (enabled && waitingForRepeat) scheduleRepeat();
  }

  useEffect(() => {
    const audio = element.current;
    const pauseWhenHidden = () => { if (document.hidden) pause(); };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    window.addEventListener('pagehide', pause);
    return () => {
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      cancelAnimationFrame(frame.current);
      window.clearTimeout(repeatTimer.current);
      if (audio) {
        audio.pause();
        if (audio.readyState >= 1) {
          const seconds = Math.max(clip.current.startSec, Math.min(audio.currentTime, currentEnd(audio)));
          if (lastSave.current !== seconds) latestSave.current(seconds);
        }
      }
    };
  }, []);

  return {
    play, pause, seek, setClip, setLoop, position, playing, loopActive, error,
    setSpeed: (rate: number) => {
      if (!element.current) return;
      element.current.defaultPlaybackRate = rate;
      element.current.playbackRate = rate;
    },
    elementProps: {
      ref: element,
      onLoadedMetadata: () => {
        const audio = element.current;
        if (audio) audio.currentTime = Math.min(desired.current, currentEnd(audio));
      },
      onPlay: () => {
        setPlaying(true);
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(time => tick(time, true));
      },
      onPause: () => { setPlaying(false); cancelAnimationFrame(frame.current); },
      onTimeUpdate: () => { if (element.current && !element.current.paused) tick(performance.now(), false); },
      onEnded: () => {
        finishCycle();
      },
      onError: () => setError('无法读取这份音频。检查网络后点播放重试。'),
    },
  };
}
