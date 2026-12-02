import { useEffect, useRef, useState } from 'react';
import { validSession } from './cloud-schema';
import { CloudClient, REFRESH_BEFORE, SYNC_API_URL, SYNC_INTERVAL, SyncError, synchronize } from './cloud-client';
import type { Snapshot, Storage } from './storage';
import type { CloudSession, SyncCheckpoint } from './sync-model';

const deviceKey = () => 'katakana-cloud:' + new URL('.', location.href).pathname;
export const cloud = new CloudClient(SYNC_API_URL);
export const canUseCloud = !!SYNC_API_URL;

export function deviceSession(): CloudSession | null {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(deviceKey()) ?? 'null');
    return validSession(saved) ? saved : null;
  } catch { return null; }
}

export function saveDeviceSession(next: CloudSession | null) {
  try {
    if (next) localStorage.setItem(deviceKey(), JSON.stringify(next));
    else localStorage.removeItem(deviceKey());
  } catch {
    if (next) throw new Error('浏览器无法记住登录状态，请检查站点存储设置。');
  }
}

export function watchDeviceSession(handle: (session: CloudSession | null) => void) {
  const listener = (event: StorageEvent) => { if (event.key === deviceKey() || event.key === null) handle(deviceSession()); };
  window.addEventListener('storage', listener);
  return () => window.removeEventListener('storage', listener);
}

type Phase = 'idle' | 'pending' | 'syncing' | 'synced' | 'offline' | 'error' | 'login';

export function useCloudSync(
  session: CloudSession | null,
  storage: Storage,
  safe: boolean,
  localReady: () => boolean,
  apply: (snapshot: Snapshot) => void,
  renew: (session: CloudSession) => void,
  checkOnMount = false,
) {
  const autoKey = deviceKey() + ':auto:' + (session?.accountId ?? 'guest');
  const [auto, setAuto] = useState(() => {
    try { return localStorage.getItem(autoKey) !== 'off'; }
    catch { return true; }
  });
  const [status, setStatus] = useState<Phase>(() => session ? 'pending' : 'idle');
  const [syncedAt, setSyncedAt] = useState<number>();
  const [issue, setIssue] = useState('');
  const [conflictBackup, setConflictBackup] = useState<SyncCheckpoint['conflictBackup']>();
  const [offline, setOffline] = useState(!navigator.onLine);
  const running = useRef<AbortController | null>(null);
  const stopAt = useRef(0);
  const lastAttempt = useRef(0);
  const debounce = useRef<number | undefined>(undefined);
  const deferred = useRef(false);
  const latest = useRef({ session, safe, localReady, auto, apply, renew });
  latest.current = { session, safe, localReady, auto, apply, renew };

  const run = useRef<(forced?: boolean) => Promise<void>>(async () => undefined);
  run.current = async (forced = false) => {
    let current = latest.current.session;
    if (!current || !canUseCloud || (!forced && !latest.current.auto)) return;
    if (!navigator.onLine) { setStatus('offline'); return; }
    if (current.expiresAt <= Date.now()) { setStatus('login'); return; }
    if (!latest.current.safe || !latest.current.localReady()) {
      if (forced) deferred.current = true;
      return;
    }
    if (running.current || Date.now() < stopAt.current) return;
    if (!forced && Date.now() - lastAttempt.current < SYNC_INTERVAL) return;
    deferred.current = false;
    const controller = new AbortController();
    running.current = controller;
    lastAttempt.current = Date.now();
    setStatus('syncing');
    setIssue('');
    try {
      if (current.expiresAt - Date.now() < REFRESH_BEFORE) {
        current = await cloud.session('refresh', {}, current.token);
        if (controller.signal.aborted) return;
        latest.current.renew(current);
      }
      const syncSession = current;
      const canApply = () => latest.current.safe && latest.current.localReady() &&
        latest.current.session?.accountId === syncSession.accountId;
      const sync = () => synchronize(storage, cloud, syncSession, forced, canApply, controller.signal);
      const outcome = navigator.locks
        ? await navigator.locks.request('katakana-sync:' + syncSession.accountId, { ifAvailable: true },
          lock => lock ? sync() : null)
        : await sync();
      if (controller.signal.aborted) return;
      if (outcome?.snapshot && canApply()) latest.current.apply(outcome.snapshot);
      if (outcome?.syncedAt) setSyncedAt(outcome.syncedAt);
      if (outcome?.conflictBackup) setConflictBackup(outcome.conflictBackup);
      deferred.current = !canApply();
      setStatus(!outcome || outcome.pending ? 'pending' : 'synced');
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof SyncError) {
        stopAt.current = error.waitUntil;
        setStatus(error.status === 401 ? 'login' : navigator.onLine ? 'error' : 'offline');
        setIssue(error.message);
      } else {
        setStatus('error');
        setIssue('同步遇到问题，资料仍保存在本机。');
      }
    } finally {
      if (running.current === controller) running.current = null;
    }
  };

  useEffect(() => {
    if (!session) return;
    void storage.readForSync().then(data => {
      if (data.checkpoint) {
        setSyncedAt(value => value ?? data.checkpoint?.syncedAt);
        setConflictBackup(value => value ?? data.checkpoint?.conflictBackup);
      }
    }).catch(() => undefined);
    const online = () => { setOffline(false); if (latest.current.auto) void run.current(true); };
    const disconnected = () => setOffline(true);
    if (latest.current.auto || checkOnMount) void run.current(true);
    const timer = window.setInterval(() => {
      if (latest.current.auto) void run.current(deferred.current);
    }, 60_000);
    window.addEventListener('online', online);
    window.addEventListener('offline', disconnected);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(debounce.current);
      window.removeEventListener('online', online);
      window.removeEventListener('offline', disconnected);
      running.current?.abort();
    };
  }, [session?.accountId, storage]);

  useEffect(() => {
    if (safe && auto) void run.current(deferred.current);
  }, [safe, auto]);

  useEffect(() => {
    if (session && status === 'login') {
      stopAt.current = 0;
      void run.current(true);
    }
  }, [session?.token]);

  return {
    status: offline && session ? 'offline' as const : status,
    syncedAt, issue, auto, conflictBackup,
    changed() {
      if (!latest.current.session) return;
      setStatus(previous => previous === 'synced' || previous === 'idle' ? 'pending' : previous);
      if (latest.current.safe && latest.current.auto) {
        window.clearTimeout(debounce.current);
        debounce.current = window.setTimeout(() => void run.current(deferred.current), 10_000);
      }
    },
    sync: () => run.current(true),
    cancel: () => running.current?.abort(),
    setAuto(enabled: boolean) {
      try { localStorage.setItem(autoKey, enabled ? 'on' : 'off'); }
      catch { /* The toggle still applies to this tab. */ }
      setAuto(enabled);
    },
  };
}
