import {
  MAX_BATCH_BYTES, MAX_BATCH_EVENTS, MAX_PERSONAL_BYTES, utf8, validBatch, validCloudEvent, validHead, validPersonal, validSession,
} from './cloud-schema';
import type { Observation } from './model';
import type { Snapshot, Storage } from './storage';
import {
  emptyPersonal, mergePersonal, sameData, viewingData, type CloudHead, type CloudSession, type TrainingBatch,
} from './sync-model';

const productionEndpoint = 'https://katakana-trainer-sync.katakana-trainer.workers.dev';
const proposedEndpoint = (import.meta.env.VITE_SYNC_API_URL ?? (import.meta.env.PROD ? productionEndpoint : ''))
  .trim().replace(/\/$/u, '');
export const SYNC_API_URL = /^https:\/\/[^/?#]+(?:\/[^?#]*)?$/u.test(proposedEndpoint) ||
  ((import.meta.env.DEV || import.meta.env.MODE === 'test') && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/u.test(proposedEndpoint))
  ? proposedEndpoint : '';
export const SYNC_INTERVAL = 15 * 60 * 1000;
export const REFRESH_BEFORE = 7 * 24 * 60 * 60 * 1000;

export class SyncError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly waitUntil = 0) {
    super(message);
  }
}

export class CloudClient {
  constructor(private endpoint: string, private send: typeof fetch = (input, init) => fetch(input, init)) {}

  private async request(path: string, signal?: AbortSignal, token?: string, data?: unknown): Promise<unknown> {
    if (!this.endpoint) throw new SyncError(503, 'unconfigured', '此版本尚未连接云同步服务。');
    const headers = new Headers({ Accept: 'application/json' });
    if (token) headers.set('Authorization', 'Bearer ' + token);
    if (data !== undefined) headers.set('Content-Type', 'application/json');
    let response: Response;
    try {
      response = await this.send(this.endpoint + '/v2/' + path, {
        method: data === undefined ? 'GET' : 'POST', headers, credentials: 'omit',
        body: data === undefined ? undefined : JSON.stringify(data), cache: 'no-store', redirect: 'error',
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000),
      });
    } catch {
      throw new SyncError(0, 'network', '无法连接云端。本机训练和保存可继续。');
    }
    let value: unknown;
    try { value = await response.json(); }
    catch { throw new SyncError(response.status, 'protocol', '云端服务返回了无法读取的数据。'); }
    if (!response.ok) {
      const error = value as { code?: string; message?: string } | null;
      const seconds = Math.max(1, Number(response.headers.get('Retry-After')) || 60);
      throw new SyncError(response.status, error?.code ?? 'remote', error?.message ?? '云同步暂时失败。',
        response.status === 429 ? Date.now() + seconds * 1000 : 0);
    }
    return value;
  }

  async session(action: 'login' | 'register' | 'rotate' | 'refresh', data: unknown, token?: string) {
    const value = await this.request(action, undefined, token, data);
    if (!validSession(value)) throw new SyncError(503, 'protocol', '云端会话格式无法读取。');
    return value;
  }

  async deleteAccount(session: CloudSession, code: string) {
    const result = await this.request('delete', undefined, session.token, { code }) as { deleted?: unknown } | null;
    if (result?.deleted !== true) throw new SyncError(503, 'protocol', '无法确认删除成功。');
  }

  async head(session: CloudSession, data?: { revision: number; personal?: CloudHead['personal']; events?: Observation[] }, signal?: AbortSignal) {
    const value = await this.request('sync', signal, session.token, data);
    if (!validHead(value)) throw new SyncError(503, 'protocol', '云端数据版本或格式无法读取。');
    return value;
  }

  async batch(session: CloudSession, { month, id }: TrainingBatch, signal?: AbortSignal) {
    const value = await this.request('batch?' + new URLSearchParams({ month, id }), signal, session.token);
    if (!validBatch(value) || value[0].day.slice(0, 7) !== month)
      throw new SyncError(503, 'protocol', '云端训练批次格式无法读取。');
    return value;
  }
}

type SyncView = Awaited<ReturnType<Storage['readForSync']>>;

function pending(view: SyncView) {
  return !view.checkpoint || !sameData(viewingData(view.snapshot), viewingData(view.checkpoint.head.personal)) ||
    !!view.deletions.deletedLibraries.length || !!Object.keys(view.deletions.deletedWords).length ||
    view.snapshot.events.some(event => !view.acknowledged.has(event.id));
}

function cloudEvent(event: Observation): Observation {
  const { id, runId, at, day, mode, device, type } = event;
  const base = { id, runId, at, day, mode, device };
  if (type === 'time') return { ...base, type, ms: event.ms, targetMs: event.targetMs, sessionMode: event.sessionMode };
  const { item, kind, source } = event;
  const word = { ...base, item, kind, source };
  if (type === 'answer') {
    const { hit, ms, input, familiar, confusions } = event;
    return { ...word, type, hit, ms, input, familiar, confusions };
  }
  if (type === 'flash') return { ...word, type, result: event.result, ms: event.ms, targetMs: event.targetMs };
  if (type === 'mark') return { ...word, type, markRevision: event.markRevision, marked: event.marked };
  return { ...word, type };
}

function nextBatch(view: SyncView) {
  const output: Observation[] = [];
  let bytes = 2;
  let month = '';
  for (const observation of view.snapshot.events) {
    if (view.acknowledged.has(observation.id)) continue;
    const event = cloudEvent(observation);
    if (!validCloudEvent(event)) throw new SyncError(400, 'event', '有旧记录格式无法同步，请保留本地备份。');
    if (!month) month = event.day.slice(0, 7);
    if (event.day.slice(0, 7) !== month) continue;
    const size = utf8.encode(JSON.stringify(event)).byteLength + 1;
    if (bytes + size > MAX_BATCH_BYTES || output.length >= MAX_BATCH_EVENTS) break;
    output.push(event);
    bytes += size;
  }
  return output;
}

export interface SyncOutcome {
  snapshot?: Snapshot;
  syncedAt?: number;
  pending: boolean;
  conflictBackup?: Pick<Snapshot, 'preferences' | 'libraries'>;
}

export async function synchronize(
  storage: Storage,
  client: CloudClient,
  session: CloudSession,
  force: boolean,
  canApply: () => boolean,
  signal?: AbortSignal,
): Promise<SyncOutcome> {
  let view = await storage.readForSync();
  if (!force && !pending(view)) {
    return { snapshot: view.snapshot, pending: false, syncedAt: view.checkpoint?.syncedAt,
      conflictBackup: view.checkpoint?.conflictBackup };
  }

  for (let round = 0; round < 4; round += 1) {
    if (!canApply() || signal?.aborted) return { pending: true };
    const remote = await client.head(session, undefined, signal);
    const missing = remote.batches.filter(batch => !view.batches.has(batch.id));
    // Keep first-time history transfer bounded. Each received segment is durable before the next.
    for (let index = 0; index < Math.min(24, missing.length); index += 4) {
      const slice = missing.slice(index, index + 4);
      const events = await Promise.all(slice.map(batch => client.batch(session, batch, signal)));
      if (signal?.aborted) return { pending: true };
      await storage.importCloudEvents(events.flat(), slice.map(batch => batch.id));
    }
    if (missing.length) view = await storage.readForSync();
    if (missing.length > 24) continue;

    const captured = view.snapshot;
    const { personal, conflicts } = mergePersonal(view.checkpoint?.head.personal ?? emptyPersonal(),
      { ...viewingData(captured), ...view.deletions }, remote.personal);
    const outbound = nextBatch(view);
    const changed = !sameData(personal, remote.personal);
    if (changed && utf8.encode(JSON.stringify(personal)).byteLength > MAX_PERSONAL_BYTES)
      throw new SyncError(413, 'capacity', '词库和设置超过云端容量，资料仍保存在本机。');
    if (changed && !validPersonal(personal))
      throw new SyncError(400, 'format', '有旧资料格式无法同步，请保留本地备份。');
    if (signal?.aborted || !canApply()) return { pending: true };

    let head = remote;
    if (changed || outbound.length) {
      try {
        head = await client.head(session, {
          revision: remote.revision,
          ...(changed ? { personal } : {}),
          ...(outbound.length ? { events: outbound } : {}),
        }, signal);
      } catch (error) {
        if (!(error instanceof SyncError) || error.code !== 'conflict') throw error;
        view = await storage.readForSync();
        continue;
      }
      if (signal?.aborted) return { pending: true };
      if (outbound.length) {
        const prior = new Set(remote.batches.map(batch => batch.id));
        await storage.importCloudEvents(outbound, head.batches.filter(batch => !prior.has(batch.id)).map(batch => batch.id));
      }
    }
    if (!canApply() || signal?.aborted) return { pending: true };
    await storage.applyCloud(captured, head, conflicts ? viewingData(captured) : undefined);
    view = await storage.readForSync();
    if (!pending(view)) return {
      snapshot: view.snapshot, syncedAt: view.checkpoint?.syncedAt, pending: false, conflictBackup: view.checkpoint?.conflictBackup,
    };
  }
  return {
    snapshot: view.snapshot, syncedAt: view.checkpoint?.syncedAt, pending: true, conflictBackup: view.checkpoint?.conflictBackup,
  };
}
