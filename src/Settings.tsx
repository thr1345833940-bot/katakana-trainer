import { useState, type ChangeEvent, type ReactNode } from 'react';
import { ArrowDownToLine, Download, Info, Smartphone, Upload, WifiOff } from 'lucide-react';
import { numberLabel, type Lexicon, type Theme } from './model';
import { appVersion, releases } from './releases';
import { BACKUP_LIMIT, readBackup, type Snapshot } from './storage';
import { Button, Heading, Message, Segments } from './ui';

export interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export function Settings({ theme, offlineReady, install, lexicon, account, hasAccount, onTheme, onExport, onRestore, onInstall }:
  { theme: Theme; offlineReady: boolean; install: InstallPrompt | null; lexicon: Lexicon;
    account: ReactNode; hasAccount: boolean;
    onTheme: (theme: Theme) => void; onExport: () => Promise<void>; onRestore: (snapshot: Snapshot) => Promise<void>;
    onInstall: () => Promise<void> }) {
  const [pending, setPending] = useState<Snapshot | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(false);
  const [working, setWorking] = useState(false);

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPending(null);
    setNotice('');
    if (file.size > BACKUP_LIMIT) {
      setNotice('备份文件超过 100 MB。');
      setError(true);
      return;
    }
    try {
      setPending(readBackup(await file.text()));
    } catch (err) {
      setNotice((err as Error).message);
      setError(true);
    }
  }

  async function perform(action: () => Promise<void>, message?: string) {
    if (working) return;
    setWorking(true);
    setNotice('');
    try {
      await action();
      setError(false);
      if (message) setNotice(message);
    } catch (err) {
      setNotice((err as Error).message);
      setError(true);
    } finally {
      setWorking(false);
    }
  }

  return <>
    <Heading title="设置">账户、显示、离线安装与数据备份</Heading>
    <div className="settings-grid">
      {account}
      <section className="panel setup-panel">
        <h2>显示主题</h2>
        <Segments<Theme> label="显示主题" selected={theme} items={[
          { label: '跟随系统', value: 'system' }, { label: '浅色', value: 'light' }, { label: '深色', value: 'dark' },
        ]} onChange={onTheme} />
      </section>

      <section className="panel setup-panel">
        <h2><Smartphone size={19} /> 桌面安装</h2>
        {install ? <Button variant="primary" onClick={() => void perform(onInstall)}><Download size={17} /> 安装应用</Button>
          : <p>Android Chrome 可从菜单安装应用或添加到主屏幕。iPhone 在 Safari 的分享菜单中选择「添加到主屏幕」。</p>}
        <p className="offline-status"><WifiOff size={16} /> {offlineReady ? '离线资源已准备好' : '首次联网打开后会缓存离线资源'}</p>
      </section>

      <section className="panel setup-panel">
        <h2>数据与备份</h2>
        <p>词库、训练记录和设置保存在此浏览器。备份包含以上数据和暂停的训练。</p>
        <div className="actions">
          <Button onClick={() => void perform(onExport, '已生成 JSON 备份。')} disabled={working}><ArrowDownToLine size={17} /> 导出完整数据</Button>
          <label className="button button-neutral file-control"><Upload size={17} /> 选择备份文件
            <input type="file" aria-label="选择备份文件" accept=".json,application/json" onChange={(event) => void readFile(event)} />
          </label>
        </div>
        {notice && <Message error={error}>{notice}</Message>}
        {pending && <div className="backup-preview">
          <p>备份包含 {pending.libraries.length} 个词库、{numberLabel(pending.events.length)} 条训练记录。</p>
          <p>恢复备份将替换此浏览器内的现有训练数据。</p>
          {hasAccount && <p>下次同步会合并云端训练历史，并把词库和设置的变更同步到其他设备。</p>}
          <div className="actions">
            <Button onClick={() => setPending(null)}>取消</Button>
            <Button variant="danger" disabled={working} onClick={() => void perform(async () => {
              await onRestore(pending);
              setPending(null);
            }, '备份已恢复。')}>替换本地数据</Button>
          </div>
        </div>}
      </section>

      <section className="panel setup-panel">
        <h2><Info size={19} /> 词库来源</h2>
        <p>公共词库 {numberLabel(lexicon.words.length)} 词 · {lexicon.updated}</p>
        <a href="./lexicon-license.html" className="text-link">词库来源与许可</a>
      </section>

      <details className="panel setup-panel release-panel">
        <summary>发布记录 <span>{appVersion}</span></summary>
        {[...releases].sort((a, b) => b.date.localeCompare(a.date)).map(release => <article key={release.version}>
          <h3>{release.title} <span>{release.version}</span></h3>
          <time dateTime={release.date}>{release.date}</time>
          <ul>{release.changes.map(change => <li key={change}>{change}</li>)}</ul>
        </article>)}
      </details>
    </div>
  </>;
}
