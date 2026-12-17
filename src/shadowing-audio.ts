import { useEffect, useRef, useState } from 'react';
import { localStudyClipper } from './shadowing-clip';
import type { Clip, StudyPlayback } from './shadowing-data';

interface Track {
  source: string | Blob;
  clip: Clip;
  position?: number;
  save: (position: number) => void;
  complete: () => void;
}

type Phase = 'idle' | 'starting' | 'playing' | 'waiting' | 'paused';
interface RepeatWait {
  remainingMs: number;
  deadline?: number;
}

export function useStudyAudio() {
  const element = useRef<HTMLAudioElement>(null);
  const clipper = useRef(localStudyClipper());
  const runtime = useRef({
    track: undefined as Track | undefined,
    settings: { totalPlays: 1, intervalSec: 0, speed: 1, continuous: false } as StudyPlayback,
    phase: 'idle' as Phase,
    wait: undefined as RepeatWait | undefined,
    timer: 0,
    position: 0,
    saved: 0,
    completed: 0,
    lastDraw: 0,
    frame: 0,
    attempt: 0,
    loaded: false,
    preparing: false,
    blobUrl: '',
  }).current;
  const [view, setView] = useState({ phase: runtime.phase, position: 0, waitSeconds: 0 });
  const [error, setError] = useState('');

  function publish() {
    const wait = runtime.wait;
    const remaining = wait ? (wait.deadline === undefined ? wait.remainingMs : wait.deadline - performance.now()) : 0;
    setView({ phase: runtime.phase, position: runtime.position, waitSeconds: Math.ceil(Math.max(0, remaining) / 1000) });
  }

  function phase(next: Phase) {
    runtime.phase = next;
    publish();
  }

  function save() {
    if (runtime.track && runtime.saved !== runtime.position) {
      runtime.saved = runtime.position;
      runtime.track.save(runtime.position);
    }
  }

  function capture() {
    const audio = element.current;
    const track = runtime.track;
    if (!audio || !track || !runtime.loaded || audio.readyState < 1) return;
    runtime.position = Math.min(track.clip.endSec, track.clip.startSec + audio.currentTime);
  }

  function seekTo(position: number) {
    const audio = element.current;
    const track = runtime.track;
    if (!audio || !track) return;
    runtime.position = Math.max(track.clip.startSec, Math.min(track.clip.endSec, position));
    if (runtime.loaded) audio.currentTime = runtime.position - track.clip.startSec;
    save();
    publish();
  }

  function stopWait() {
    window.clearTimeout(runtime.timer);
    runtime.wait = undefined;
  }

  function fail(message: string) {
    runtime.attempt++;
    stopWait();
    element.current?.pause();
    phase('paused');
    setError(message);
  }

  function startAudio() {
    const audio = element.current;
    if (!audio || !runtime.track || !runtime.loaded) return;
    const attempt = ++runtime.attempt;
    void audio.play().catch((reason: unknown) => {
      if (attempt !== runtime.attempt || runtime.phase !== 'starting') return;
      if (reason instanceof DOMException && reason.name === 'AbortError') {
        phase('paused');
        return;
      }
      fail('音频暂时无法播放，请再次点播放。');
    });
  }

  function tickWait() {
    window.clearTimeout(runtime.timer);
    const deadline = runtime.wait?.deadline;
    if (runtime.phase !== 'waiting' || deadline === undefined) return;
    const remaining = deadline - performance.now();
    if (remaining <= 0) {
      stopWait();
      const start = runtime.track?.clip.startSec;
      if (start !== undefined) seekTo(start);
      phase('starting');
      startAudio();
    } else {
      publish();
      runtime.timer = window.setTimeout(tickWait, Math.min(1000, remaining));
    }
  }

  function play() {
    const audio = element.current;
    const track = runtime.track;
    if (!audio || !track || runtime.phase === 'starting' || runtime.phase === 'playing' || runtime.phase === 'waiting') return;
    if (runtime.wait) {
      runtime.wait.deadline = performance.now() + runtime.wait.remainingMs;
      phase('waiting');
      tickWait();
      return;
    }
    if (runtime.preparing) {
      phase('starting');
      return;
    }
    if (!runtime.loaded) {
      load(track, runtime.settings, true, runtime.position);
      return;
    }
    if (audio.error) audio.load();
    setError('');
    if (runtime.phase === 'idle' || runtime.position >= track.clip.endSec - .02) {
      runtime.completed = 0;
      if (runtime.position >= track.clip.endSec - .02) seekTo(track.clip.startSec);
    }
    phase('starting');
    startAudio();
  }

  function pause() {
    const audio = element.current;
    if (!audio || !runtime.track || runtime.phase === 'idle') return;
    if (runtime.wait?.deadline !== undefined) {
      runtime.wait.remainingMs = Math.max(0, runtime.wait.deadline - performance.now());
      runtime.wait.deadline = undefined;
      window.clearTimeout(runtime.timer);
    } else if (runtime.phase === 'playing') {
      capture();
      save();
    }
    runtime.attempt++;
    phase('paused');
    audio.pause();
  }

  function finish() {
    const track = runtime.track;
    if (!track || runtime.phase !== 'playing') return;
    runtime.position = track.clip.endSec;
    save();
    runtime.completed++;
    if (runtime.settings.totalPlays !== null && runtime.completed >= runtime.settings.totalPlays) {
      phase('idle');
      track.complete();
      return;
    }
    const remainingMs = runtime.settings.intervalSec * 1000;
    runtime.wait = { remainingMs, deadline: performance.now() + remainingMs };
    phase('waiting');
    tickWait();
  }

  function discardTrack(audio: HTMLAudioElement) {
    runtime.attempt++;
    stopWait();
    cancelAnimationFrame(runtime.frame);
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (runtime.blobUrl) URL.revokeObjectURL(runtime.blobUrl);
    runtime.blobUrl = '';
    runtime.loaded = false;
    runtime.preparing = false;
    runtime.track = undefined;
  }

  function close() {
    const audio = element.current;
    if (!audio) return;
    pause();
    discardTrack(audio);
    clipper.current.clear();
    phase('idle');
  }

  function applySettings() {
    const audio = element.current;
    if (!audio) return;
    const { totalPlays, intervalSec, speed } = runtime.settings;
    audio.defaultPlaybackRate = speed;
    audio.playbackRate = speed;
    audio.loop = totalPlays === null && intervalSec === 0;
  }

  function configure(settings: StudyPlayback) {
    const previous = runtime.settings;
    runtime.settings = settings;
    applySettings();
    const wait = runtime.wait;
    if (!wait) return;
    if (settings.totalPlays !== null && runtime.completed >= settings.totalPlays) {
      const advance = runtime.phase === 'waiting';
      stopWait();
      phase('idle');
      if (advance) runtime.track?.complete();
    } else if (previous.intervalSec !== settings.intervalSec) {
      const now = performance.now();
      const remaining = wait.deadline === undefined ? wait.remainingMs : wait.deadline - now;
      wait.remainingMs = Math.max(0, remaining + (settings.intervalSec - previous.intervalSec) * 1000);
      if (wait.deadline !== undefined) wait.deadline = now + wait.remainingMs;
      tickWait();
      if (wait.deadline === undefined) publish();
    }
  }

  function load(track: Track, settings: StudyPlayback, autoplay: boolean, restored = track.position) {
    const audio = element.current;
    if (!audio) return;
    pause();
    discardTrack(audio);
    const pendingTrack = { ...track };
    runtime.track = pendingTrack;
    runtime.settings = settings;
    runtime.completed = 0;
    runtime.lastDraw = 0;
    runtime.position = restored !== undefined && restored >= track.clip.startSec && restored < track.clip.endSec
      ? restored : track.clip.startSec;
    runtime.saved = runtime.position;
    setError('');
    phase(autoplay ? 'starting' : 'idle');

    const setSource = (url: string) => {
      audio.src = url;
      runtime.loaded = true;
      runtime.preparing = false;
      applySettings();
      if (runtime.position > track.clip.startSec) audio.currentTime = runtime.position - track.clip.startSec;
      if (runtime.phase === 'starting') startAudio();
    };

    if (typeof track.source === 'string') {
      setSource(track.source);
      return;
    }
    runtime.preparing = true;
    void clipper.current.slice(track.source, track.clip).then(blob => {
      if (runtime.track !== pendingTrack) return;
      runtime.blobUrl = URL.createObjectURL(blob);
      setSource(runtime.blobUrl);
    }).catch(() => {
      if (runtime.track !== pendingTrack) return;
      runtime.preparing = false;
      clipper.current.clear();
      fail('无法准备导入的音频片段，请再次点播放。');
    });
  }

  function seek(position: number) {
    if (runtime.wait) {
      pause();
      stopWait();
    }
    seekTo(position);
  }

  function restart() {
    const track = runtime.track;
    if (!track) return;
    stopWait();
    runtime.completed = 0;
    seekTo(track.clip.startSec);
    if (runtime.phase === 'waiting') phase('paused');
    play();
  }

  function draw(time: number) {
    if (runtime.phase !== 'playing') return;
    if (time - runtime.lastDraw >= 80) {
      runtime.lastDraw = time;
      capture();
      if (Math.abs(runtime.position - runtime.saved) >= .85) save();
      publish();
    }
  }

  function animate(time: number) {
    if (runtime.phase !== 'playing') return;
    draw(time);
    runtime.frame = requestAnimationFrame(animate);
  }

  useEffect(() => {
    const audio = element.current;
    function visibility() {
      if (document.hidden && runtime.phase === 'playing') {
        capture();
        save();
      }
      if (!document.hidden) tickWait();
    }
    window.addEventListener('pagehide', pause);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      window.removeEventListener('pagehide', pause);
      document.removeEventListener('visibilitychange', visibility);
      if (audio) {
        if (runtime.phase === 'playing' && runtime.loaded && audio.readyState >= 1 && runtime.track) {
          runtime.position = Math.min(runtime.track.clip.endSec, runtime.track.clip.startSec + audio.currentTime);
          save();
        }
        discardTrack(audio);
      }
      clipper.current.clear();
    };
  }, []);

  return {
    ...view, play, pause, seek, restart, close, load, configure, error,
    active: view.phase === 'playing' || view.phase === 'starting' || view.phase === 'waiting',
    isActive: () => runtime.phase === 'playing' || runtime.phase === 'starting' || runtime.phase === 'waiting',
    elementProps: {
      ref: element,
      onLoadedMetadata: () => {
        const audio = element.current;
        if (audio && runtime.track && runtime.loaded) {
          const offset = runtime.position - runtime.track.clip.startSec;
          if (Math.abs(audio.currentTime - offset) > .05) audio.currentTime = offset;
        }
      },
      onPlay: () => {
        if (!runtime.track || element.current?.paused || runtime.phase !== 'starting') return;
        phase('playing');
        cancelAnimationFrame(runtime.frame);
        runtime.frame = requestAnimationFrame(animate);
      },
      onPause: () => {
        const audio = element.current;
        if (runtime.phase === 'playing' && audio?.paused && !audio.ended) pause();
      },
      onTimeUpdate: () => draw(performance.now()),
      onEnded: () => { if (element.current?.ended) finish(); },
      onError: () => {
        if (runtime.track && element.current?.error) fail('无法读取音频，请检查连接后重试。');
      },
    },
  };
}
