import { useState } from 'react';
import { Check, Cloud, RotateCcw } from 'lucide-react';
import { codeProblem } from './cloud-schema';
import { canUseCloud, cloud, type useCloudSync } from './use-cloud';
import type { CloudSession } from './sync-model';
import { Button, Message } from './ui';

type Form = 'login' | 'register' | 'rotate' | 'delete' | 'logout';
const phaseLabels = {
  idle: '未同步', pending: '有数据待同步', syncing: '正在同步', synced: '已同步',
  offline: '离线', error: '同步失败', login: '需要重新登录',
};

interface Props {
  session: CloudSession | null;
  sync: ReturnType<typeof useCloudSync>;
  hasGuestData: () => Promise<boolean>;
  connect: (session: CloudSession, mergeLocal: boolean) => Promise<void>;
  disconnect: (clear: boolean) => Promise<void>;
  onExport: () => Promise<void>;
  exportConflict: () => void;
}

export function AccountPanel({ session, sync, hasGuestData, connect, disconnect, onExport, exportConflict }: Props) {
  const [form, setForm] = useState<Form>();
  const [pending, setPending] = useState<CloudSession>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState('');
  const [includeGuest, setIncludeGuest] = useState(true);

  function open(next?: Form) {
    setForm(next);
    setPending(undefined);
    setProblem('');
    setNotice('');
  }

  async function act(callback: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setProblem('');
    try { await callback(); }
    catch (error) { setProblem(error instanceof Error ? error.message : '账户操作暂时失败。'); }
    finally { setBusy(false); }
  }

  async function submit(data: FormData) {
    const code = String(data.get('code') ?? '');
    const confirmation = String(data.get('confirmation') ?? '');
    if (form === 'register') {
      const problem = codeProblem(code);
      if (problem) throw new Error(problem);
      const registration = await cloud.session('register', { code, confirmation, invite: data.get('invite') ?? '' });
      await connect(registration, includeGuest);
      open();
    } else if (form === 'login') {
      const next = await cloud.session('login', { code });
      if (!session && await hasGuestData()) setPending(next);
      else { await connect(next, false); open(); }
    } else if (form === 'rotate' && session) {
      const newCode = String(data.get('newCode') ?? '');
      const problem = codeProblem(newCode);
      if (problem) throw new Error(problem);
      await connect(await cloud.session('rotate', { code, newCode, confirmation }, session.token), false);
      open(); setNotice('登录码已更换。其他设备需要重新登录。');
    } else if (form === 'delete' && session) {
      await cloud.deleteAccount(session, code);
      await disconnect(data.has('clear'));
    }
  }

  const signedIn = session && sync.status !== 'login';
  return <section className="panel setup-panel" aria-label="账户与同步">
    <h2><Cloud size={19} /> 账户与同步</h2>
    {!canUseCloud ? <p>此版本的云同步尚未启用。本机训练、词库和备份可继续使用。</p> : <>
      {session ? <>
        <p>{signedIn ? '匿名账户已登录' : '本机保留账户资料'} · <span role="status">{phaseLabels[sync.status]}</span></p>
        <p>{sync.syncedAt ? '最近成功同步 ' + new Date(sync.syncedAt).toLocaleString() : '尚无成功同步记录'}</p>
        {sync.status === 'pending' && <p>本机修改或历史批次等待传输。</p>}
        {sync.issue && <p>{sync.issue}</p>}
        <label className="check-control"><input type="checkbox" checked={sync.auto}
          onChange={event => sync.setAuto(event.target.checked)} /> 自动同步（每 15 分钟检查待同步修改）</label>
        <div className="account-actions">
          {signedIn ? <Button variant="primary" disabled={busy || sync.status === 'syncing' || sync.status === 'offline'}
            onClick={() => void sync.sync()}><RotateCcw size={15} /> 立即同步</Button>
            : <Button variant="primary" disabled={busy} onClick={() => open('login')}>重新登录</Button>}
          <Button disabled={busy} onClick={() => void act(onExport)}>导出个人数据</Button>
          {signedIn && <Button disabled={busy} onClick={() => open('rotate')}>修改登录码</Button>}
          <Button disabled={busy} onClick={() => open('logout')}>退出登录</Button>
          {signedIn && <Button variant="danger" disabled={busy} onClick={() => open('delete')}>删除云端账户</Button>}
        </div>
        {sync.conflictBackup && <p>发现同项修改冲突。可下载合并前的本机版本。 <Button onClick={exportConflict}>下载冲突备份</Button></p>}
      </> : <>
        <p>创建匿名账户后，可在另一台设备用同一个登录码恢复资料。</p>
        <div className="account-actions">
          <Button variant="primary" disabled={busy} onClick={() => open('register')}>创建匿名账户</Button>
          <Button disabled={busy} onClick={() => open('login')}>登录已有账户</Button>
        </div>
      </>}

      {pending ? <div className="account-form">
        <h3>使用哪些数据？</h3>
        <p>此浏览器已有访客资料。可合入此账户，或使用云端账户资料并把访客资料保留在本机。</p>
        <div className="account-actions">
          <Button variant="primary" disabled={busy} onClick={() => void act(() => connect(pending, true))}>合并本地与云端</Button>
          <Button disabled={busy} onClick={() => void act(() => connect(pending, false))}>使用云端数据</Button>
          <Button disabled={busy} onClick={() => void act(onExport)}>先导出本机备份</Button>
          <Button disabled={busy} onClick={() => open()}>取消</Button>
        </div>
      </div> : form === 'logout' ? <div className="account-form">
        <h3>退出后回到访客训练</h3>
        <p>保留的本机资料可在再次登录同一账户时继续使用。</p>
        <div className="account-actions">
          <Button disabled={busy} variant="primary" onClick={() => void act(() => disconnect(false))}>退出并保留</Button>
          <Button disabled={busy} variant="danger" onClick={() => void act(() => disconnect(true))}>退出并清除本机账户资料</Button>
          <Button disabled={busy} onClick={() => open()}>取消</Button>
        </div>
      </div> : form && <form key={form} className="account-form" onSubmit={event => {
        event.preventDefault();
        const current = event.currentTarget;
        const data = new FormData(current);
        void act(async () => {
          // Only the active form holds codes. Clear its controls after each attempt.
          try { await submit(data); } finally { current.reset(); }
        });
      }}>
        <label>{form === 'register' ? '设定登录码' : form === 'login' ? '登录码' : '当前登录码'}
          <input name="code" type="password" required autoComplete={form === 'register' ? 'new-password' : 'current-password'} maxLength={256} />
        </label>
        {form === 'register' && <>
          <label>确认登录码<input name="confirmation" type="password" required autoComplete="new-password" maxLength={256} /></label>
          <label>邀请码（如有）<input name="invite" type="password" autoComplete="off" maxLength={256} /></label>
          <label className="check-control"><input type="checkbox" checked={includeGuest}
            onChange={event => setIncludeGuest(event.target.checked)} /> 也同步当前访客资料</label>
        </>}
        {form === 'rotate' && <>
          <label>新登录码<input name="newCode" type="password" required autoComplete="new-password" maxLength={256} /></label>
          <label>确认新登录码<input name="confirmation" type="password" required autoComplete="new-password" maxLength={256} /></label>
        </>}
        {form === 'delete' && <>
          <p>删除当前云端数据后，旧提交中可能仍然留有记录。</p>
          <label className="check-control"><input name="ack" type="checkbox" required /> 确认删除当前云端账户</label>
          <label className="check-control"><input name="clear" type="checkbox" /> 同时清除本机账户资料</label>
        </>}
        <div className="account-actions">
          <Button type="submit" variant={form === 'delete' ? 'danger' : 'primary'} disabled={busy}>
            <Check size={16} />{busy ? '处理中…' : { login: '确认登录', register: '确认创建', rotate: '确认更改', delete: '确认删除' }[form]}
          </Button>
          <Button disabled={busy} onClick={() => open()}>取消</Button>
        </div>
      </form>}
      {problem && <Message error>{problem}</Message>}
      {notice && <Message>{notice}</Message>}
      <details className="cloud-privacy" open={form === 'register' || undefined}>
        <summary>登录码与隐私</summary>
        <p>用至少 8 个字符组成独特的登录码。Unicode 按 NFC 规范化，大小写及空格按输入保留。登录码是唯一恢复凭证。</p>
        <p>训练记录、已提取词汇、词库和设置通过 HTTPS 存入 GitHub 私有仓库。个人资料以未额外加密的 JSON 保存，管理员有权读取。文章原文和当前训练画面只在本机处理。请避免把敏感资料作为词条保存。</p>
        <p>删除会移除当前云端数据，Git 历史提交可能留有记录。</p>
      </details>
    </>}
  </section>;
}
