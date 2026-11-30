import type { ButtonHTMLAttributes, CSSProperties, ReactNode } from 'react';
import { Activity, AlignVerticalSpaceAround, Focus, GitCompareArrows, Layers3, Zap } from 'lucide-react';
import { type Config, type Mode, MODE_INFO } from './model';
import { wordLength } from './kana';

export const modeIcons = {
  flash: Zap, flow: AlignVerticalSpaceAround, kana: Focus,
  contrast: GitCompareArrows, word: Layers3, mixed: Activity,
};

export function ModeIcon({ mode, size = 22 }: { mode: Mode; size?: number }) {
  const Icon = modeIcons[mode];
  return <Icon size={size} strokeWidth={1.65} aria-hidden="true" />;
}

export function Button({ children, variant = 'neutral', className = '', ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'neutral' | 'quiet' | 'danger'; children: ReactNode }) {
  return <button type="button" className={'button button-' + variant + ' ' + className} {...props}>{children}</button>;
}

export function Segments<T extends string | number>({ items, selected, onChange, label }:
  { items: readonly { value: T; label: string }[]; selected: T; onChange: (value: T) => void; label: string }) {
  return <div className="segments" role="group" aria-label={label}>
    {items.map((item) => <button key={item.value} type="button" aria-pressed={item.value === selected}
      onClick={() => onChange(item.value)}>{item.label}</button>)}
  </div>;
}

export function Heading({ title, children, tools }: { title: string; children?: ReactNode; tools?: ReactNode }) {
  return <header className="page-heading">
    <div><h1>{title}</h1>{children && <p>{children}</p>}</div>{tools && <div className="heading-tools">{tools}</div>}
  </header>;
}

export function Message({ children, error }: { children: ReactNode; error?: boolean }) {
  return <p className={'message' + (error ? ' error' : '')} role={error ? 'alert' : 'status'}>{children}</p>;
}

export function Stat({ label, value, detail }: { label: string; value: ReactNode; detail?: string }) {
  return <div className="stat"><span>{label}</span><strong>{value}</strong>{detail && <small>{detail}</small>}</div>;
}

export function Kana({ word, config, className = '', style }: {
  word: string; config: Config; className?: string; style?: CSSProperties;
}) {
  const variables = {
    '--glyphs': Math.max(1, wordLength(word) + [...word].filter((char) => char === '・').length),
    '--font-size': config.size + 'px', ...style,
  } as CSSProperties;
  return <span lang="ja" style={variables} className={'kana-text font-' + config.font + ' ' + config.direction + ' ' + className}>
    {word}
  </span>;
}

export function modeName(mode: Mode) {
  return MODE_INFO[mode].label;
}
