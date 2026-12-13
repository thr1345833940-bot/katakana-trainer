import { useEffect, useLayoutEffect, useRef } from 'react';

interface MediaControls {
  title: string;
  active: boolean;
  play: () => void;
  pause: () => void;
  previous?: () => void;
  next?: () => void;
  seek: (seconds: number) => void;
  elapsed: number;
  duration: number;
  speed: number;
}

function bind(session: MediaSession, action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
  try {
    session.setActionHandler(action, handler);
  } catch {
    // Platforms expose different subsets of the Media Session actions.
  }
}

export function useStudyMediaSession(controls: MediaControls | undefined) {
  const latest = useRef(controls);
  latest.current = controls;
  const enabled = !!controls;
  const hasPrevious = !!controls?.previous;
  const hasNext = !!controls?.next;

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!enabled || !session) return;
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ['play', () => latest.current?.play()],
      ['pause', () => latest.current?.pause()],
      ['stop', () => latest.current?.pause()],
      ['previoustrack', hasPrevious ? () => latest.current?.previous?.() : null],
      ['nexttrack', hasNext ? () => latest.current?.next?.() : null],
      ['seekto', ({ seekTime }) => { if (seekTime !== undefined) latest.current?.seek(seekTime); }],
    ];
    for (const [action, handler] of handlers) bind(session, action, handler);
    return () => {
      for (const [action] of handlers) bind(session, action, null);
    };
  }, [enabled, hasNext, hasPrevious]);

  const title = controls?.title;
  useLayoutEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !title || typeof MediaMetadata !== 'function') return;
    session.metadata = new MediaMetadata({
      title, album: 'Katakana Trainer',
      artwork: [{ src: new URL('icon-192.png', document.baseURI).href, sizes: '192x192', type: 'image/png' }],
    });
    return () => { session.metadata = null; };
  }, [title]);

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!session || !enabled) return;
    session.playbackState = controls?.active ? 'playing' : 'paused';
    return () => { session.playbackState = 'none'; };
  }, [enabled, controls?.active]);

  useEffect(() => {
    const session = navigator.mediaSession;
    if (!enabled || !session?.setPositionState) return;
    return () => { session.setPositionState(); };
  }, [enabled]);

  useEffect(() => {
    if (!controls || !navigator.mediaSession?.setPositionState) return;
    const { elapsed, duration, speed } = controls;
    navigator.mediaSession.setPositionState({ position: Math.min(elapsed, duration), duration, playbackRate: speed });
  }, [controls?.elapsed, controls?.duration, controls?.speed]);
}
