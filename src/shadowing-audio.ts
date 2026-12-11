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
  const [position, setPosition] = useState(desired.current);
  const [playing, setPlaying] = useState(false);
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
    const audio = element.current;
    const end = audio ? currentEnd(audio) : clip.current.endSec;
    const bounded = Math.max(clip.current.startSec, Math.min(seconds, end));
    if (audio && audio.readyState >= 1) audio.currentTime = bounded;
    update(bounded, true);
  }

  function tick(now: number, animate: boolean) {
    const audio = element.current;
    if (!audio || audio.readyState < 1) return;
    const end = currentEnd(audio);
    if (!audio.paused && audio.currentTime >= end - .015) {
      if (looping.current) seek(clip.current.startSec);
      else {
        audio.pause();
        seek(end);
      }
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
    audio.pause();
    // Persist even when a click unmounts the player before the native pause event.
    if (audio.readyState >= 1) {
      const time = Math.max(clip.current.startSec, Math.min(audio.currentTime, currentEnd(audio)));
      update(time, true);
    }
  }

  function setClip(next: Clip, autoplay = false) {
    pause();
    clip.current = next;
    seek(next.startSec);
    if (autoplay) play();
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
    play, pause, seek, setClip, position, playing, error,
    setSpeed: (rate: number) => {
      if (!element.current) return;
      element.current.defaultPlaybackRate = rate;
      element.current.playbackRate = rate;
    },
    setLoop: (enabled: boolean) => { looping.current = enabled; },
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
        if (looping.current) { seek(clip.current.startSec); play(); }
        else pause();
      },
      onError: () => setError('无法读取这份音频。检查网络后点播放重试。'),
    },
  };
}
