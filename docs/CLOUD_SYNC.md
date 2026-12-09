# 匿名账户与云同步

GitHub Pages 提供应用和公共词库。浏览器用 IndexedDB 保存训练进度、个人词库、统计事件和设置。Cloudflare Worker 处理账户和同步请求，通过 GitHub REST API 读写独立私有仓库。训练和文章提取均在浏览器运行。

## 数据映射与迁移

| 本机资料 | 云端内容 |
| --- | --- |
| `fields.preferences` | `state.json` 的 `preferences`，包括主题、上次训练模式、各模式时长、速度、词长、类别、词库、混合比例、横竖排、字体、字号、行间距、密度，以及闪读和跑步机各自的自动发音开关 |
| `libraries` | `state.json` 的 `libraries`，使用原词库 ID，保留名称、片假名词、释义、词源和英语 IPA |
| `events` | 按月份归档的训练事件。保留会话 ID、曝光、主动标记及取消标记、作答对错、混淆记录、反应时间、设备类别和计时；v0.2 另记录标记修订号、闪读限时与阅读阶段。统计和自适应权重由事件重算 |
| `fields.run` | 暂停位置和当前题留在本机。登录后开始临时专项训练时，确认的词表另存为个人词库，结果页可改名、合并或丢弃 |
| 导入原文、编辑中的材料、公共词库和公共翻译 | 在浏览器内处理或由网站提供 |
| 设备上的退出选择、自动同步开关、账户会话 | 每个浏览器独立保存。浏览器语音音色由设备提供 |

原有访客 IndexedDB 升级后沿用同名数据库，其中全部原有资料保留。每个账户使用另一个独立数据库。注册可复制访客资料。登录已有账户时，可合并访客资料、直接恢复账户资料或取消，并可先下载访客备份。访客数据库可在退出后继续使用。退出可保留或清除该账户的本机副本。

完整备份与词库导入仍使用原有的 v1 格式。恢复到账户工作区后，服务器会合并已归档的训练事件。备份恢复造成的词库与设置变更会进入下一次同步。账户同步时使用的修订号、已下载批次和删除标记留在该账户数据库。发音开关属于可跨设备合并的个人设置，语音引擎及设备语音资源仍留在本机。

## 数据仓库结构

~~~text
accounts/{loginHmac}.json
users/{accountId}/profile.json
users/{accountId}/state.json
users/{accountId}/training/{YYYY-MM}/{batchId}.json
~~~

- 账户索引和档案保存随机 UUID、HMAC 索引、创建时间、认证版本和数据版本。注册、改码或删除的多文件更新使用一次 Git 提交。删除覆盖当前账户索引和个人资料目录。
- 每个账户的 `state.json` 保存修订号、个人状态和训练批次目录。批次以所提交 JSON 的 SHA-256 为 ID，以稳定事件 ID 还原统计，以原有会话 ID 关联多段训练。
- 一次同步最多提交一批。Worker 以固定仓库和已验证会话自行组装路径。个人状态修订号用于重建冲突，Git 分支引用以快速前进方式提交，遇到竞争先重读、再合并。状态和新批次同时落入同一个提交。

## 同步行为

默认开启自动同步。打开网站、显式登录和恢复联网可检查远端，其余自动同步最多每 15 分钟启动一次，并先在本机检查待同步数据。导词或设置修改稍后合并提交。作答时先保存到本机，结束或返回训练台后可触发下一次同步。手动同步随时可从设置发起，仍受服务器频率限制。

设置按独立字段对照最后确认的服务器版本。自定义词库按词库 ID 和片假名拼写合并，释义和词源可独立合并。若同一字段在不同设备修改，已提交的服务器版本优先，浏览器保留最近一次冲突前的本机备份。删除标记先持久化在本机，直到服务器确认。已删除的词库 ID 不再复用，已见到词汇删除标记的设备可以主动重新添加该词。

下载过的训练事件按 ID 去重。网络中断后会继续同步，已提交但响应丢失的批次可在下次恢复时从服务器确认。批次多时，新设备可能需要多轮同步。同步状态及最近成功时间见设置。

新版客户端使用 `/v2` 云协议同步新设置、带修订号的标记/取消事件及限时数据。Worker 保留 `/v1` 兼容入口，并在旧客户端写入设置时保留云端已有的新版语音开关和智能词库设置。新版取消标记是追加事件，旧设备重新上传旧标记时不能覆盖较新的取消修订。

默认限额为 300 个账户、每账户 12 MiB、其中词库与设置至多 512 KiB，单批至多 96 KiB 或 300 个事件。超限时保留本机资料，可导出备份。使用 Cloudflare 免费 Worker 的平台限流，每来源每分钟最多 12 次账户请求，每账户每分钟最多 8 次同步写和 120 次同步读。区域限流计数为近似值。GitHub 限流时客户端依据服务端给出的等待时间重试。

## Worker 部署

1. 创建私有的 `katakana-trainer-data`，初始化默认分支和文档。保持 Pages 关闭，无需设置工作流。
2. 在 [GitHub 细粒度 Token 管理](https://github.com/settings/personal-access-tokens) 创建仓库专用 Token。资源所有者选择仓库所在帐号，仓库访问选择 **Only select repositories** 并只选数据仓库。设置 **Contents · Read and write**，保留自动附带的 **Metadata · Read**，设置有效期。
3. 在 `worker/wrangler.jsonc` 核对 Worker 名、本站 Pages 源、数据仓库和分支。站点构建的默认 Worker URL 在 `src/cloud-client.ts`。预览环境可以用 `VITE_SYNC_API_URL` 覆盖。
4. 通过 Wrangler 登录 Cloudflare 后部署。默认使用免费 Workers 配额。生产绑定的类型要用 Secret，以免明文配置被部署差异或管理界面回显。

~~~sh
npx wrangler@4.170.0 login
npx wrangler@4.170.0 deploy --config worker/wrangler.jsonc --keep-vars
npx wrangler secret put LOGIN_HMAC_SECRET --config worker/wrangler.jsonc
npx wrangler secret put SESSION_SIGNING_SECRET --config worker/wrangler.jsonc
npx wrangler secret put GITHUB_TOKEN --config worker/wrangler.jsonc
npx wrangler secret list --config worker/wrangler.jsonc
~~~

远程或容器环境可用 `npx wrangler@4.170.0 login --device --browser=false` 发起授权，在浏览器确认设备码后让命令完成，再执行 `whoami`。浏览器登录状态、API Token 的有效期与执行环境能否取得凭证分别核对；已在另一台机器保存授权，并不表示当前环境已经登录。升级现有 Worker 时沿用现有 Secrets，并使用上面的 `--keep-vars` 部署参数。

也可在 Cloudflare 网站的 **Worker → Settings → Variables and Secrets** 把每项添加为 **Secret**。清单只核对名称和绑定类型。可选邀请码通过 `INVITE_CODE` Secret 设置，配合 `REQUIRE_INVITE` 使用。`PUBLIC_REGISTRATION` 控制注册是否开放。部署新版本后，`GET /v2/health` 应返回 HTTP 200 且 `protocol: 2`；兼容检查 `GET /v1/health` 应继续返回 HTTP 200 且 `protocol: 1`。随后使用合成数据做登录、跨设备同步、重试和删除验收。

## 认证、密钥与恢复

- 登录码采用 Unicode NFC。按规范化后的码点计 8 至 128 字符，大小写和首尾空格保留，拒绝控制字符、仅空白及明显弱码。登录码只通过 HTTPS 发给 Worker。服务器持久化 HMAC 查询索引。
- 浏览器保存带签名的 30 天会话，在剩余不到 7 天时可续期。无需跨站 Cookie。改码递增认证版本，使旧会话失效。退出会从本机移除会话，删除账户或改码可让遗失设备的旧会话失效。
- 站点与 Worker 之间按配置的源开放 CORS，数据权限由服务端会话确认。GitHub Pages 的同一域名下各路径属于同一浏览器源，应维护该域名下代码的可信性。
- 用密码管理器分别生成并备份两枚独立的高熵密钥，例如各 32 个随机字节。把原值保存在账号持有者的密码管理器中，标识用途与恢复日期。禁止将它们写入代码、仓库、构建产物或日志。
- 保留现用的 `LOGIN_HMAC_SECRET` 才能用原登录码找到既有账户。恢复部署时设置同一值。直接改用新密钥会使现有登录索引失效。若原密钥遗失，恢复个人数据需管理员协助并依赖既有快照或浏览器导出。更换 `SESSION_SIGNING_SECRET` 会使早先会话失效，用户可用原登录码重新登录。
- GitHub Token 到期前创建同范围的新 Token，在 Worker 更新 `GITHUB_TOKEN` Secret，核对健康检查和合成数据写入，再撤销旧 Token。

## 备份与删除

管理员可在受保护环境克隆私有仓库，并把 Git bundle 保存到受访问控制的备份位置。记录备份的分支、提交 SHA 和数据版本，定期在隔离工作目录用 `git bundle verify` 和合成数据验证恢复。恢复时先暂停 Worker 公开路由、导出现行仓库，再在私有分支验证索引、档案、状态和全部批次。切回服务分支后重新做注册、登录和同步冒烟测试。

训练数据以明文 JSON 保存在私有仓库，管理员有权读取。用户删除账户会从当前分支移除索引及个人资料。Git 历史及既有备份可能仍保留记录。
