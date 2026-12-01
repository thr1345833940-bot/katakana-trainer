import { useMemo, useState } from 'react';
import { ArrowLeft, Check, Play } from 'lucide-react';
import {
  DURATIONS, MAX_WORD_LENGTH, MODE_INFO, RATIOS, SECONDS, numberLabel, usesWords,
  type Config, type Lexicon, type Library, type Mode,
} from './model';
import { makePools, phasesFor, setupProblem } from './training';
import { Button, Heading, Message, ModeIcon, Segments } from './ui';

interface Props {
  mode: Mode;
  initial: Config;
  lexicon: Lexicon;
  libraries: Library[];
  tempWords?: string[];
  onBack: () => void;
  onStart: (config: Config) => void;
  onLibraries: () => void;
}

export function Setup({ mode, initial, lexicon, libraries, tempWords, onBack, onStart, onLibraries }: Props) {
  const [config, setConfig] = useState(initial);
  const [settings, setSettings] = useState(false);
  const pools = useMemo(() => makePools(config, lexicon, libraries, tempWords), [config, lexicon, libraries, tempWords]);
  const problem = setupProblem(mode, config, pools);
  const hasWords = usesWords(mode);
  const usesReal = hasWords && (mode !== 'word' || config.wordMix !== 'novel');
  const showCategories = hasWords && mode !== 'mixed' && !tempWords && !!(lexicon.details || config.publicCategory);
  const reader = mode === 'flash' || mode === 'flow' || mode === 'mixed';
  const patch = (change: Partial<Config>) => setConfig((value) => ({ ...value, ...change }));
  function toggleLibrary(id: string) {
    patch({ libraryIds: config.libraryIds.includes(id) ? config.libraryIds.filter((item) => item !== id) : [...config.libraryIds, id] });
  }

  return <>
    <Button variant="quiet" className="back-link" onClick={onBack}><ArrowLeft size={17} /> 返回</Button>
    <Heading title={MODE_INFO[mode].label} tools={<span className="page-mode-icon"><ModeIcon mode={mode} size={30} /></span>}>
      {MODE_INFO[mode].description}
    </Heading>
    <div className="setup-grid">
      <div className="panel setup-panel">
        <section>
          <h2>训练时长</h2>
          <Segments label="训练时长" items={DURATIONS.map((minutes) => ({
            value: minutes, label: minutes ? minutes + ' 分钟' : '不限时',
          }))} selected={config.minutes} onChange={(minutes) => patch({ minutes })} />
        </section>

        {reader && <section>
          <h2>{mode === 'flash' ? '每词限时' : '每词间隔'}</h2>
          <Segments label={mode === 'flash' ? '每词限时' : '每词间隔'} items={SECONDS.map((seconds) => ({ value: seconds, label: seconds + ' 秒' }))}
            selected={config.seconds} onChange={(seconds) => patch({ seconds })} />
          {mode === 'mixed' && <small>闪读环节按此限时识别，跑步机环节按此间隔换词。</small>}
        </section>}

        {mode === 'word' && !config.publicCategory && <section>
          <h2>出题材料</h2>
          <Segments<Config['wordMix']> label="出题材料" items={[
            { value: 'real', label: '实际词汇' }, { value: 'blend', label: '混合 · 20% 陌生组合' },
            { value: 'novel', label: '陌生组合' },
          ]} selected={config.wordMix} onChange={(wordMix) => patch({ wordMix })} />
        </section>}

        {hasWords && <section>
          <h2>词长范围</h2>
          <div className="length-range">
            <label>最短 <input aria-label="最短词长" type="number" min={1} max={MAX_WORD_LENGTH}
              value={config.minLength} onChange={(event) => patch({ minLength: event.target.valueAsNumber || 1 })} /></label>
            <span>至</span>
            <label>最长 <input aria-label="最长词长" type="number" min={1} max={MAX_WORD_LENGTH}
              value={config.maxLength} onChange={(event) => patch({ maxLength: event.target.valueAsNumber || 1 })} /></label>
            <span>字符</span>
          </div>
          <small>长音和小假名各计一个字符，中点不计。</small>
        </section>}

        <section>
          <h2>阅读方向</h2>
          <Segments<Config['direction']> label="阅读方向" selected={config.direction}
            items={[{ value: 'horizontal', label: '横排' }, { value: 'vertical', label: '竖排' }]}
            onChange={(direction) => patch({ direction })} />
        </section>
        <section>
          <Button variant="quiet" className="display-options" aria-expanded={settings}
            onClick={() => setSettings(!settings)}>{settings ? '收起显示设置' : '字号、字体与间距'}</Button>
          {settings && <div className="display-grid">
            <label>字号 <output>{config.size}</output><input aria-label="字号" type="range" min={24} max={116} step={4}
              value={config.size} onChange={(event) => patch({ size: Number(event.target.value) })} /></label>
            <Segments<Config['font']> label="日文字体" selected={config.font} items={[
              { value: 'sans', label: '黑体' }, { value: 'serif', label: '明朝体' },
            ]} onChange={(font) => patch({ font })} />
            {(mode === 'flow' || mode === 'mixed') && <>
              <label>词间距 <output>{config.lineGap}</output><input aria-label="词间距" type="range" min={8} max={80} step={4}
                value={config.lineGap} onChange={(event) => patch({ lineGap: Number(event.target.value) })} /></label>
              <Segments<Config['density']> label="显示密度" selected={config.density}
                items={[{ value: 3, label: '疏' }, { value: 5, label: '适中' }, { value: 7, label: '密' }]}
                onChange={(density) => patch({ density })} />
            </>}
          </div>}
        </section>
      </div>

      <div className="setup-aside">
        {(usesReal || showCategories) && <section className="panel setup-panel sources-panel">
          <h2>词库来源</h2>
          {tempWords && <p className="muted">临时词库 · {numberLabel(tempWords.length)} 个词</p>}
          {showCategories && <label className="public-category">公共词库分类
            <select value={config.publicCategory ?? ''} onChange={(event) => {
              const category = event.target.value;
              patch(category ? { publicCategory: category, ratio: 0, wordMix: 'real' } : { publicCategory: undefined });
            }}>
              <option value="">不限定分类</option>
              {config.publicCategory && !Object.hasOwn(lexicon.counts, config.publicCategory) &&
                <option value={config.publicCategory}>{config.publicCategory}（当前不可用）</option>}
              {Object.entries(lexicon.counts).map(([category, count]) =>
                <option value={category} key={category}>{category} · {numberLabel(count)} 词</option>)}
            </select>
          </label>}
          {config.publicCategory && <p className="source-count">仅使用此分类 · {numberLabel(pools.public.length)} 个符合词长的词</p>}
          {usesReal && !config.publicCategory && <>
            <Segments label="自定义词库比例" items={RATIOS.map((ratio) => ({ value: ratio, label: ratio + '%' }))}
              selected={config.ratio} onChange={(ratio) => patch({ ratio })} />
            <div className="ratio-bar" aria-hidden="true"><span style={{ width: config.ratio + '%' }} /></div>
            <div className="source-count"><span>自定义 {config.ratio}% · {numberLabel(pools.custom.length)} 词</span>
              <span>公共 {100 - config.ratio}% · {numberLabel(pools.public.length)} 词</span></div>
            {config.ratio > 0 && !tempWords && <div className="library-picks">
              {libraries.map((library) => <label key={library.id} className="library-pick">
                <input type="checkbox" checked={config.libraryIds.includes(library.id)} onChange={() => toggleLibrary(library.id)} />
                <span>{library.name}</span><small>{numberLabel(library.words.length)} 词</small>
              </label>)}
              {!libraries.length && <Button onClick={onLibraries}>导入词库</Button>}
            </div>}
          </>}
        </section>}
        {mode === 'mixed' && <section className="panel setup-panel">
          <h2>{config.minutes ? '训练顺序' : '每轮训练顺序'}</h2>
          <ol className="phase-list">{phasesFor(mode, config.minutes).map((phase, index) =>
            <li key={index}><ModeIcon mode={phase.mode} size={16} /><span>{phase.novel ? '陌生组合解码' : MODE_INFO[phase.mode].label}</span>
              <small>{Math.floor(phase.seconds / 60)}:{String(phase.seconds % 60).padStart(2, '0')}</small></li>)}</ol>
        </section>}
        {!usesReal && mode === 'word' && <section className="panel setup-panel">
          <h2>陌生组合</h2><p className="muted">根据常见日语音拍组合生成，最低 3 字符。</p>
        </section>}
        <div className="setup-action">
          {problem && <Message error>{problem}</Message>}
          <Button variant="primary" disabled={!!problem} onClick={() => onStart(config)}><Play size={18} /> 开始训练</Button>
          {!problem && <small><Check size={13} /> 配置会保留到下次训练</small>}
        </div>
      </div>
    </div>
  </>;
}
