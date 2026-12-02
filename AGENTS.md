# Katakana Trainer 续作

开始前读 docs/STATUS.md、docs/REQUIREMENTS.md 和 docs/TESTING.md。调整抽样或计时前读 docs/ALGORITHM.md。

- 只在本项目的新仓库中工作。配置和发布时保留专用账号其他仓库、域名和站点。
- 文章原文、编辑中材料和训练进度保持在浏览器本地。开启同步时，只上传当前账户已保存的结构化词汇、训练事件和设置。测试用合成输入。构建物和日志不包含登录码、Token、密钥或个人训练内容。
- 云同步开发先读 docs/CLOUD_SYNC.md。核对数据库迁移、访客与账户隔离、删除标记、Git 修订冲突和断网恢复。
- 正式版本按 SemVer 发布。先用候选版在 Pages 和 Worker 验收真实账号流程，再更新 package.json 与 package-lock.json、src/releases.ts、docs/CHANGELOG.md 和 docs/STATUS.md。核对正式 Pages 构建后创建同版本 Git Tag 和 GitHub Release，发布说明只记录已验收的功能。
- v0.1.0 是正式基线。后续修改先记录在 docs/CHANGELOG.md 的「未发布」，发版时归入对应版本，并更新设置页使用的 src/releases.ts。
- 优先保证手机启动、自动训练和低操作负担。更改数据格式、计数口径或控制方式时同步更新文档。
- 保留词库构建脚本、版本与 EDRDG 署名。检查词库并集去重和固定配额。
- 交付前执行构建、单元测试与相关交互验证，更新状态、变更及相关文档。分别记录本地验证、远程提交与线上验证。
