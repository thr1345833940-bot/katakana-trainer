import { BarChart3, BookOpenText, Gauge, Headphones, Moon, Settings, Sun, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';

export type Route = 'home' | 'libraries' | 'shadowing' | 'stats' | 'settings';

const navigation = [
  { page: 'home', title: '训练台', icon: Gauge },
  { page: 'libraries', title: '词库', icon: BookOpenText },
  { page: 'shadowing', title: '跟读听写', icon: Headphones },
  { page: 'stats', title: '统计', icon: BarChart3 },
  { page: 'settings', title: '设置', icon: Settings },
] as const;

export function Shell({ children, page, dark, offline, onMove, onTheme }:
  { children: ReactNode; page: Route; dark: boolean; offline: boolean;
    onMove: (page: Route) => void; onTheme: () => void }) {
  const ThemeIcon = dark ? Sun : Moon;
  return <div className="app-shell">
    <aside className="sidebar">
      <button onClick={() => onMove('home')} className="brand" type="button" aria-label="Katakana Trainer 训练台">
        <img src="./icon-192.png" alt="" width={39} height={39} />
        <span><strong>Katakana Trainer</strong><small>片假名专项训练</small></span>
      </button>
      <nav className="navigation" aria-label="主导航">
        {navigation.map(({ page: item, title, icon: Icon }) => <button type="button" key={item}
          onClick={() => onMove(item)} aria-current={page === item ? 'page' : undefined}>
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" /><span>{title}</span>
        </button>)}
      </nav>
      <div className="shell-bottom">
        {offline && <span className="offline-pill"><WifiOff size={15} /> 离线</span>}
        <button className="theme-toggle" aria-label={dark ? '使用浅色主题' : '使用深色主题'} type="button" onClick={onTheme}>
          <ThemeIcon size={19} strokeWidth={1.7} /><span>{dark ? '浅色主题' : '深色主题'}</span>
        </button>
      </div>
    </aside>
    <main className="workspace-page" id="main">{children}</main>
  </div>;
}
