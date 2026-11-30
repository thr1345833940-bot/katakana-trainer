# 当前状态 · v0.1.0

已部署到 GitHub Pages。推送 main 自动构建和测试，定期任务刷新公共词库。

| 项目 | 状态 |
| --- | --- |
| 训练、词库、统计、本地保存 | 已实现 |
| 公共词库 | 正式站 11,846 词，2026-11-30 版 |
| GitHub 仓库 | [katakana-trainer](https://github.com/thr1345833940-bot/katakana-trainer) |
| 正式站 | [开始训练](https://thr1345833940-bot.github.io/katakana-trainer/) |
| 首次发布 | [GitHub Actions 作业](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46351746573) |
| 验收 | [测试与验收](TESTING.md) |

## 已执行检查

GitHub Actions 完成词库更新、构建、13 项单元测试、20 项浏览器交互测试和 Pages 发布。使用正式地址打开浏览器，验证闪读与暂停、日文文本提取与半角去重、临时词库立即训练，并确认设置页显示离线资源就绪。同账号既有 Pages 项目发布前后的配置一致，均可访问。

手机真机安装及跨浏览器验收待补。已知边界包括系统字库回退、部署路径间本地数据独立、首次缓存需联网，以及长时间累计事件扩大备份体积。下一步优先尝试平假名基准和留出新词测验。
