import pkg from '../package.json';

export const appVersion = 'v' + pkg.version;

export const releases = [
  {
    version: 'v0.1.0', date: '2026-12-02', title: '片假名训练台 · 首次正式发布',
    changes: [
      '六种训练模式，支持限时闪读、字形辨析、横竖排、错题复习和训练统计。',
      '公共词库提供中文释义和已有词源。支持「IT技术」专项、词库混合及 TXT、CSV、JSON 导入。',
      '可创建匿名账户，用同一个登录码在其他设备恢复词库、训练记录与设置。支持断网后重试同步。',
      '访客可离线训练并使用 JSON 备份。导入文章在本机提取词汇。',
    ],
  },
];
