# 测试与验收

~~~sh
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:e2e
~~~

本地已有 Chromium 时可指定 PLAYWRIGHT_CHROMIUM_EXECUTABLE 的绝对路径。浏览器测试用生产构建和 Pages 风格的 /katakana-trainer/ 子路径。覆盖手机和桌面流程、词库、曝光与作答、运行中的滚动、比例、离线、备份、组合模式及后台暂停。

线上验收需要新仓库的实际 Pages URL。检查 Actions 步骤、实际手机安装、离线重开与账号已有项目访问。记录实测结果后更新当前状态。

## 2026-11-30 实测

| 检查 | 结果 |
| --- | --- |
| TypeScript 与 Vite 生产构建 | 通过，Service Worker 预缓存 8 项静态资源 |
| Vitest 单元测试 | 13 项通过 |
| Chrome for Testing 159.0.8154.6 + Playwright | 20 项通过，手机触屏视口和桌面各 10 项 |
| 原始词典快照复建 | 用同一对 gzip 生成的 JSON 与内置版逐字节相同 |
| Pages 子路径及同源邻接站点 | 本地服务下确认断网重开、词库与记录保留，邻接路径不受 Service Worker 控制 |
| 正式站、真机安装与跨浏览器测试 | 待线上发布，测试环境为 Chromium 模拟手机与桌面 |

浏览器用例含快速开始、暂停与回看、后台暂停、整合训练场景切换、真实作答分项、TXT／CSV／JSON 及粘贴、全量自定义与等量混合、离线与数据备份。轴向排版及滚动位移由浏览器实际渲染验证。

人工核对了 412 px 移动视口的首页与竖排跑步机，并检测 320 px 宽度的全屏题面和底部控制。两个宽度均无水平溢出。320 × 610 视口中竖排阅读区高 419 px。

交付包已解压验证文件完整，Git bundle 经验证可克隆独立 main 分支，干净检出的生产构建通过。
