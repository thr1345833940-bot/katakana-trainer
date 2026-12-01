# 公共词库来源与许可

初始快照使用 2026-11-29 版 JMdict_e 和 JMnedict XML，下载地址、版本与 SHA-256 在 public/lexicon.json 的 sources 中。

| 类别 | 词数 |
| --- | ---: |
| 常用 | 2,200 |
| IT 与科技 | 1,600 |
| 新闻与经济 | 246 |
| 科学与动植物 | 1,700 |
| 扩展外来语 | 4,200 |
| 人名 | 950 |
| 地名 | 950 |
| 合计 | 11,846 |

仅使用原样就是片假名的表记或无表记条目的原始片假名读法。NFKC 归一化、保留词内中点、筛选 2–26 字符、去重、过滤部分罕见及陈旧条目。JMdict 按领域、优先标记和稳定散列采样。JMnedict 取人地名标签。生成题排除用另有 131,542 个拼写。约 4.0 MB 的 JSON 包含训练词、排除集、逐词分类和详情。JMdict 的英文释义按义项保留，词源来自 lsource 字段。JMnedict 人地名显示词典收录的名称原文。语域及使用频度以具体场景为准。

公共词库改编自 Electronic Dictionary Research and Development Group 的 JMdict 与 JMnedict，底层词典版权归 James William Breen 和 Electronic Dictionary Research and Development Group 所有。改编集合按 CC BY-SA 4.0 分发。词库、设置及使用公共词的题面均可进入站内署名。

运行 python3 scripts/refresh-corpus.py 下载官方文件并复现筛选。使用 --cache 参数从同一版原始压缩包复现。每周及主分支发布时更新，上游下载或校验失败时暂停当次发布。

- [EDRDG 许可与更新条件](https://www.edrdg.org/edrdg/licence.html)
- [JMdict 项目](https://www.edrdg.org/wiki/JMdict-EDICT_Dictionary_Project.html)
- [JMnedict 项目](https://www.edrdg.org/enamdict/enamdict_doc.html)
- [官方文件目录](https://www.edrdg.org/pub/Nihongo/)
- [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
