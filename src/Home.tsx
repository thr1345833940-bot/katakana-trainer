import { ArrowDownRight, ArrowRight, ChevronRight, Play, SlidersHorizontal } from 'lucide-react';
import {
  MODE_INFO, MODES, durationLabel, type Config, type Mode, type RunState,
} from './model';
import { currentCard, phaseFor } from './training';
import { Button, Heading, ModeIcon } from './ui';

interface Props {
  last: Mode;
  config: Config;
  resume: RunState | null;
  onQuick: () => void;
  onCombined: () => void;
  onSetup: (mode: Mode) => void;
}

const samples: Record<Mode, [string, string]> = {
  flash: ['インターフェース', 'アーキテクチャ'],
  flow: ['モジュール', 'レイテンシー'],
  kana: ['ヌ', 'メ'],
  contrast: ['シ', 'ツ'],
  word: ['ネットワーク', 'スループット'],
  mixed: ['カタカナ', 'シミュレーション'],
};

export function Home({ last, config, resume, onQuick, onCombined, onSetup }: Props) {
  const selected = resume ? phaseFor(resume).mode : last;
  const example = resume && currentCard(resume)?.cue;
  const language = samples[selected];
  const time = config.minutes ? config.minutes + ' 分钟' : '不限时';
  return <>
    <Heading title="片假名训练">提高字形识别速度，练到能连续读。</Heading>
    <section className="start-hero" aria-label={resume ? '继续上次训练' : '快速开始'}>
      <div className="hero-copy">
        <span className="hero-kicker"><ModeIcon mode={selected} size={16} /> {resume ? '继续上次训练' : '快速开始'}</span>
        <h2>{MODE_INFO[selected].label}</h2>
        <p>{resume ? '已练 ' + durationLabel(resume.elapsedMs) + ' · ' + resume.totals.shown + ' 次曝光'
          : [selected === 'flash' || selected === 'flow' ? config.seconds + ' 秒/词' : undefined, time,
            selected === 'flash' || selected === 'flow' || selected === 'word'
              ? config.publicCategory || (config.ratio ? '自定义 ' + config.ratio + '%' : '公共词库') : undefined].filter(Boolean).join(' · ')}</p>
        <div className="hero-actions">
          <Button variant="primary" onClick={onQuick}><Play size={18} fill="currentColor" />{resume ? '继续训练' : '开始训练'}</Button>
          <Button variant="quiet" onClick={() => onSetup(last)}><SlidersHorizontal size={17} /> 调整设置</Button>
        </div>
      </div>
      <div className="hero-sample" aria-hidden="true">
        <span className="sample-glyph font-sans" lang="ja">{example || language[0]}</span>
        <span className="sample-next font-sans" lang="ja"><ArrowDownRight size={17} /> {language[1]}</span>
      </div>
    </section>

    <section className="mode-section">
      <div className="section-heading"><h2>训练模式</h2>
        <button type="button" className="text-button" onClick={onCombined}>开始综合训练 <ArrowRight size={16} /></button></div>
      <div className="mode-grid">
        {MODES.map((mode) => <button type="button" key={mode} className={'mode-card mode-' + mode}
          onClick={() => onSetup(mode)}>
          <span className="mode-icon"><ModeIcon mode={mode} /></span>
          <span className="mode-details"><strong>{MODE_INFO[mode].label}</strong><small>{MODE_INFO[mode].description}</small></span>
          <ChevronRight className="mode-arrow" size={17} aria-hidden="true" />
        </button>)}
      </div>
    </section>
  </>;
}
