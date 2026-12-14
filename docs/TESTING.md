# 测试与验收

## 2026-12-15 · v0.5.1 跟读播放范围

- Mac 生产构建、29 项单元测试、62 项移动及桌面 Chromium 用例通过。
- 跟读范围仅含整段和单句。验证选单句时暂停等待点选、在正文切换具体句子、切回整段，以及跨模式保留已选句。

## 2026-12-14 · v0.5.0 听读播放器

- Mac 上 TypeScript 及生产构建通过，29 项单元测试、60 项桌面及移动视口 Chromium 用例、6 项 WebKit 听读用例通过。
- 浏览器覆盖固定播放栏、无间隔不限循环、有限循环及暂停等待、筛选队列换条、列表末条停止、单句播完停留，以及重新加载后离线播放 ZIP 音频。页面隐藏及系统媒体动作使用浏览器测试模拟。
- 核对两批 58 个独立 MP3 可解码，解码时长和时间轴差异小于 1 毫秒。
- iPhone 与 Android 真机锁屏、长间隔结束后自动继续和系统控件展示待验收。[发布流水线](https://github.com/thr1345833940-bot/katakana-trainer/actions/workflows/pages.yml)

## 2026-12-12 · v0.4.0 日语汉字注音

- Mac 上 `npm run build` 通过，包含 TypeScript 检查。本机未运行测试套件。
- 核对 20 条材料，共 342 个不重叠注音区间；每条日语标题和原文中的汉字均有平假名读音。所有 290 个正文注音区间都位于一个句子时间范围内。
- 对比 `origin/main` 中的原始清单，标题、正文、详情、原始音频引用及时间轴字段均未改写。
- PR #7 的 GitHub Actions 通过 29 项单元测试、56 项移动／桌面 Chromium 用例及生产构建。[运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/48954583718)
- 合并后 main Actions 再次通过 29 项单元测试、56 项 Chromium 用例、生产构建和 Pages 部署。[运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/48954822487)。公共词库上游下载失败时，流程使用已提交的快照继续发布。
- 线上首页、主脚本、跟读模块脚本与样式、batch-001 清单均返回 HTTP 200；已确认版本为 v0.4.0，线上脚本包含注音开关和 ruby 样式，清单中有标题及正文注音。

## 2026-12-12 · v0.3.1 循环播放

- Mac 上 TypeScript 与 Vite 生产构建通过。未新增或运行本机测试用例。
- GitHub Actions PR #6 上 29 项单元测试及 56 项移动／桌面 Chromium 用例通过。[运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/48947739472)
- 远程验证覆盖现有训练器和跟读・听写流程。循环次数为额外重播次数，默认不限；间隔默认 0 秒。每条材料的设置写入本地 IndexedDB。

## 2026-12-12 · v0.3.0 跟读・听写

- Mac 上 TypeScript 检查、29 项单元测试、生产构建及 8 项新增 Chromium 用例通过。移动、桌面各验证答案遮挡与恢复、跨批次检索及复习集合、ZIP 离线播放、第二份音频末段的限界与循环。
- 逐项比较资源包清单，20 条原有字段和两套日中原稿均保留。两份 MP3 逐字节相同并记录 SHA-256。
- 本机强制对齐 20 段，复算 18 处 FFmpeg 长停顿。38 个句子有独立播放时间，15 个零时长分词保留人工复核标记。[资源与时间轴核验](SHADOWING.md)

## 2026-12-09 · v0.2.0 发布前复核

- 从远端候选分支恢复提交 `318e275`，TypeScript 检查、29 项 Vitest 与生产构建重新通过。此次构建的离线资源标识为 `186ee6c8ea04d592`。
- GitHub Actions #33 在同一候选提交上成功，延续此前移动／桌面 Chromium 48 项交互验证。[运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46959334227)
- 本轮本地尝试运行 48 项 Playwright 用例，全部在浏览器启动阶段受阻：`/usr/bin/chromium` 只有启动脚本，所指向的 `/usr/lib/chromium/chromium` 不存在。随后从 Playwright 官方 CDN 安装浏览器收到 HTTP 403，未能执行本轮本地交互断言；不能记为本地 E2E 通过。
- 生产 Pages 返回 HTTP 200；Worker `/v1/health` 返回 HTTP 200 和协议 1，`/v2/health` 返回 HTTP 401。v0.2.0 尚未部署，GitHub 仍只有 v0.1.0 正式 Release。
- 当前执行环境没有 Cloudflare API Token 或已保存的 Wrangler 登录，Cloudflare 管理页面也要求登录。GitHub 连接器仍可操作仓库，但它不提供 Cloudflare 部署权限。授权接入后先部署并验证 Worker v2，再合并候选、验证 Pages 并创建 v0.2.0 标签与 Release。真机及系统语音验收仍待补。

## 2026-12-03 · v0.2.0 候选状态

| 检查 | 结果 |
| --- | --- |
| TypeScript 检查 | 通过 |
| Vitest | 29 项通过，含 Worker v1/v2 协议兼容与旧设置保留测试 |
| 生产构建 | 通过 |
| Playwright 用例发现 | 48 项，移动与桌面各 24 项 |
| 本地 Playwright 浏览器运行 | 未执行成功：当前环境缺少 `chrome-headless-shell`，启动时报 `Executable doesn't exist`；先前下载浏览器时网络返回 403 |
| GitHub Actions #28 | 提交 `95214ce` 上 48/48 项通过，移动与桌面 Chromium 各 24 项。 [运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46952124786) |
| GitHub Actions #29 | 提交 `f5ffb76` 上 48/48 项通过；测试先确认标记取消已写入 IndexedDB，再刷新检查持久化状态。 [运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46954435336) |
| GitHub Actions #30 | 提交 `0c57539` 上 47/48 项通过。唯一失败是测试用文本包含匹配「チ」，同时选中「チャ／チュ／チョ」；应用行为未报告失败，修复后由 #31 复测通过。 [运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46956623316) |
| GitHub Actions #31 | 提交 `43b11ac` 上 48/48 项通过；精确字符定位修复后移动／桌面 Chromium 回归完整通过。 [运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46958084722) |
| GitHub Actions #32 | 提交 `0d53662` 上 48/48 项通过；本次提交只更新状态与验收记录，功能代码与 #31 相同。 [运行记录](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46958725856) |
| 线上 Worker | `/v1/health` 返回 HTTP 200、协议 1；`/v2/health` 尚不可用。当前环境无 `CLOUDFLARE_API_TOKEN`，Wrangler 报未认证，Worker v2 未部署 |
| Pages、正式标签与 Release | v0.2.0 尚未发布；线上仍是 v0.1.0，v0.1.0 标签未改动 |

旧闪读记录不包含每词限时，既有数据保留但不回填或推断；超时按限时分组仅使用具备可靠限时字段的新记录。

~~~sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
~~~

本地已有 Chromium 时可指定 PLAYWRIGHT_CHROMIUM_EXECUTABLE 的绝对路径。浏览器测试用生产构建和 Pages 风格的 /katakana-trainer/ 子路径。覆盖手机和桌面流程、词库、曝光与作答、运行中的滚动、比例、离线、备份、组合模式及后台暂停。

发布后在正式地址检查主要训练流程与离线缓存就绪状态。此次自动化运行使用 GitHub Actions 的 Chromium 桌面及移动视口模拟，没有在真实 Android Chrome 或 iOS Safari 设备上运行；真机安装及发音授权仍待验收。

## 2026-11-30 实测

| 检查 | 结果 |
| --- | --- |
| TypeScript 与 Vite 生产构建 | 通过，Service Worker 预缓存 8 项静态资源 |
| Vitest 单元测试 | 13 项通过 |
| Chrome for Testing 159.0.8154.6 + Playwright | 20 项通过，手机触屏视口和桌面各 10 项 |
| 原始词典快照复建 | 用同一对 gzip 生成的 JSON 与内置版逐字节相同 |
| Pages 子路径及同源邻接站点 | 本地服务下确认断网重开、词库与记录保留，邻接路径不受 Service Worker 控制 |
| 正式站 | HTTP 200，实测快速闪读、换词与暂停、半角文本提取与去重、临时专项训练和离线缓存就绪 |
| GitHub Actions | 生产构建、13 项单元测试、20 项交互测试与发布通过。 [首次运行](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46351746573) |
| 既有 Pages 站点 | 部署前后均返回 HTTP 200，Pages 配置一致 |
| 真机安装与跨浏览器测试 | 未执行，自动交互覆盖 Chromium 手机和桌面视口 |

浏览器用例含快速开始、暂停与回看、后台暂停、整合训练场景切换、真实作答分项、TXT／CSV／JSON 及粘贴、全量自定义与等量混合、离线与数据备份。轴向排版及滚动位移由浏览器实际渲染验证。

人工核对了 412 px 移动视口的首页与竖排跑步机，并检测 320 px 宽度的全屏题面和底部控制。两个宽度均无水平溢出。320 × 610 视口中竖排阅读区高 419 px。

交付包已解压验证文件完整，Git bundle 经验证可克隆独立 main 分支，干净检出的生产构建通过。

## 2026-12-01 分类与词条详情

- 本地生产构建、13 项单元测试和 24 项 Chromium 交互测试通过。
- 在手机触屏和桌面视口验证专项训练只从所选分类出题，分类设置刷新后保留。验证双点、双击和键盘打开词条，暂停后可继续。
- 从原始快照重建后，训练词、排除集和七个分类的词数逐项一致。11,846 条训练词均有释义或名称原文，1,549 条附有词源资料。

## 2026-12-01 词库 JSON v1 与限时闪读

- JSON Schema 校验通过。14 项单元测试、生产构建和 26 项 Chromium 交互测试通过。
- 手机与桌面均验证版本化 JSON 导入、超时后立即显示中文释义与英语 IPA、等待读完、刷新恢复、临时训练转存、详情导出和限时识别计数。

## 2026-12-01 公共词库中文释义

- 本地生产构建、14 项单元测试与 28 项 Chromium 交互测试通过。手机与桌面视口均验证双击查词、闪读超时、英文展开及断网缓存。
- 内置、线上原版及 2026-12-01 上游快照的普通词义项均有匹配的中文释义。已核对拼写去重、排除集及分类词数。验证修订后的英文义项只在有对应中文时应用补充数据。

## 2026-12-01 发音、错题复习与 IT技术

- 本地生产构建、15 项单元测试和 30 项 Chromium 交互测试通过。验证单字符、相似字形、单词测试与综合训练错答时暂停，保留反馈，主动确认后才换题。刷新恢复后错题只计一次。
- 手机与桌面视口验证闪读直接显示英文，并用模拟设备语音检查日语词条、英文释义和英语词源的播放参数与切题停止。自定义词缺少本地英语音色时显示提示。系统语音真机输出依赖设备，尚未实机收听。
- 核对「IT技术」的 1,019 个词与附件的归一化拼写集合一致。验证分类专练、原有分类词数、公共总数去重和断网缓存。

## 2026-12-02 IT技术释义与词源

- 核对 1,019 个词均有中文释义，并验证现有释义优先、英语词源及音标合并。生产构建、15 项单元测试和 32 项 Chromium 交互测试通过。验证闪读超时显示 `[g]` 和英语词源发音入口，以及补充资料的离线缓存。

## 云同步候选版

~~~sh
npm run check
npm test
npm run build
npm run test:e2e
~~~

云同步浏览器用例在移动与桌面 Chromium 中运行完整的客户端和 Worker 路由，并通过测试替身执行 GitHub 请求。覆盖访客数据库迁移、两台设备的词库与训练合并、保留释义和 IPA、断网训练、重复同步、删除和旧版设备同步、账户退出和本机资料隔离。另用合成原文检查上传载荷。

候选版生产构建通过。Vitest 24 项通过，Chromium 移动与桌面交互共 38 项通过，其中 6 项是新增的账户与同步用例。模拟服务端已保存写入、客户端未收到回执。重新打开应用后，本机随后作出的删除仍可同步。验证旧版资料的额外字段和导入原文均未出现在同步载荷。

真实 GitHub 私有仓库单独用 REST API 验证了中日文 JSON 的创建、读取、更新、删除、并发 SHA 冲突、快进冲突恢复及同一请求重试。该验证使用仓库管理会话。Worker 的仓库专用凭证另行验证。

在临时私有分支上用本地 Worker 运行真实 GitHub 集成验收。并发同码注册一成功一拒绝。两账户隔离，第二会话可读取归档，旧版本写入重试后合并，重复批次无新增提交。改码后旧码和旧会话失效，合成账户 2/2 已删除，测试分支已清理。初次验收遇到上游超时，加入同一请求的有界重试后通过复测。

Worker 正常运行后，在有网络的环境执行以下命令。默认使用本站生产 Worker。脚本创建两个合成账户并在验收后移除当前资料。启用邀请码时通过运行环境设置 `KATAKANA_TEST_INVITE`。可通过 `KATAKANA_SYNC_URL`、`KATAKANA_SITE_ORIGIN` 指定候选环境。

~~~sh
node scripts/verify-worker.mjs
~~~

发布前还应打开实际 Pages 地址，在两个独立浏览器工作区实测登录、导词、同步和断网重试，并记录候选构建、Worker 版本和实际结果。

## 2026-12-02 生产云同步验收

- 修正 Worker 请求的重定向模式。生产健康检查返回 HTTP 200，仓库专用 Secret 通过真实 GitHub 读写验收。Worker 版本为 `1f03884b-104f-441f-8771-eceee65c062b`。
- `node scripts/verify-worker.mjs` 验证并发同码注册、账户隔离、中日文数据、训练批次、冲突重试、重复上传、改码、旧会话失效及删除。两个合成账户均已从当前数据中清理。
- 候选提交 `93654f4` 通过生产构建、25 项单元测试、38 项 Chromium 交互测试和 Pages 部署。[GitHub Actions](https://github.com/thr1345833940-bot/katakana-trainer/actions/runs/46829789332)
- 正式站用独立的手机视口和桌面 Chromium 会话验证注册、导入、词库及词源资料恢复、断网训练与编辑、恢复联网后双端同步。浏览器验收账户已清理。手机真机安装仍待验证。
