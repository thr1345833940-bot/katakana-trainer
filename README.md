# Katakana Trainer · 片假名专项训练

在手机和电脑上练习片假名的视觉识别。支持单字符、相似字形、逐词闪读、连续滚动、单词测试及综合训练。

当前版本 **v0.3.0**。 [开始训练](https://thr1345833940-bot.github.io/katakana-trainer/) · [GitHub 仓库](https://github.com/thr1345833940-bot/katakana-trainer) · [当前发布状态](docs/STATUS.md)

## 本地运行

需要 Node.js 22.12 或更新版本。

~~~sh
npm ci
npm run dev
~~~

检查生产构建与离线行为时运行以下命令，打开终端显示的地址。

~~~sh
npm run build
npm run preview
~~~

## 答题与导词

- 首页可用上一次配置快速开始。训练内按左上角返回可保存进度。选择题支持数字键 1 至 4，自动模式支持方向键和 M 标记。焦点不在按钮和输入控件时可用空格暂停。
- 从「词库 → 导入词汇」粘贴文章或选择 UTF-8 文件。核对预览后可保存到正式词库，或立即进入五分钟、100% 临时词库的闪读。
- 在训练配置中可勾选多个词库，选择 0%、25%、50%、75% 或 100%。同时训练陌生组合时，该比例应用于真实词。
- 在「设置」可导出完整 JSON。新设备在同一位置选择文件并确认恢复。站点地址发生变化时可用备份迁移。

## 跟读・听写

从主导航进入「跟读听写」，可使用内置两批共 20 条日语短篇。材料支持学习、跟读、背诵和听写，进度按材料保存在当前浏览器。可按语法、知识锚点等检索并保存复习集合。[材料格式、离线导入与本地对齐](docs/SHADOWING.md)

## 匿名账户与同步

在「设置 → 账户与同步」可创建匿名账户、同步和导出练习资料。用同一个登录码可在另一台设备恢复词库、设置和训练记录。访客可继续使用本地训练和 JSON 备份。版本变更可在设置的「发布记录」查看。[修改履历](docs/CHANGELOG.md)

导入文章在浏览器内提取。已保存或用于临时专项训练的词表可同步到私有数据仓库。登录码是账户的唯一恢复凭证，管理员可读取仓库中的个人资料。删除当前账户后，历史提交可能留有记录。

## 在新仓库重新部署

创建专用账号下的全新仓库，名称建议为 katakana-trainer。免费 GitHub Pages 路径使用公开仓库。公开内容包括应用代码和授权公共词库。

若使用交接包，在解压目录运行以下命令获得包含开发历史的 Git 工作目录。

~~~sh
git clone -o checkpoint katakana-trainer.bundle katakana-trainer
cd katakana-trainer
gh auth login --hostname github.com --git-protocol https --web --scopes workflow
gh api user --jq .login
~~~

确认显示的是 AI 专用账号。把下面的 YOUR_AI_LOGIN 替换为该用户名，再创建新仓库。

~~~sh
gh repo create YOUR_AI_LOGIN/katakana-trainer --public --source . --remote origin --push
~~~

名称已被占用时选择独立的新名字。在新仓库的 Settings → Pages 将 Source 设为 GitHub Actions，在 Actions → Test and deploy GitHub Pages 运行工作流。也可运行 gh workflow run pages.yml。

等待 deploy 成功，打开该作业或 Pages 设置给出的实际链接。如果账号主页用了自定义域名，新项目页可能沿用该域名下的子路径。配置只需在新仓库完成。后续推送 main 或每周计划会构建、测试并部署。 [GitHub Pages 工作流](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

## 手机安装

首次联网打开 Pages 地址。在「设置」看到「离线资源已准备好」后，可从 Android Chrome 菜单安装应用或添加到主屏幕。iPhone 从 Safari 分享菜单选择「添加到主屏幕」。缓存就绪后，核心训练与备份可断网使用。

## 开发文档

- [需求](docs/REQUIREMENTS.md) · [设计](docs/DESIGN.md) · [调度算法](docs/ALGORITHM.md)
- [词库来源与许可](docs/DATA_SOURCES.md) · [测试](docs/TESTING.md)
- [云同步、迁移和 Worker 部署](docs/CLOUD_SYNC.md)
- [开发状态](docs/STATUS.md) · [待办](docs/BACKLOG.md) · [变更日志](docs/CHANGELOG.md)
