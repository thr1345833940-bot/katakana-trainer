import pkg from '../package.json';

export const appVersion = 'v' + pkg.version;

export const releases = [
  {
    version: 'v0.1.0', date: '2026-11-30', title: '片假名训练台',
    changes: [
      '六种训练模式，支持限时闪读、字形辨析、横排与竖排。',
      '公共词库和自定义词库可按比例混合，支持文本、TXT、CSV 与 JSON 导入。',
      '根据作答、耗时和难词标记调整练习，记录训练统计。',
      '提供本地数据备份，安装到手机主屏幕后可离线训练。',
    ],
  },
];
