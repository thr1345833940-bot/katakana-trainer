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

## IT技术

`public/lexicon-it.json` 是「IT技术」分类的片假名拼写数组，首批 1,019 个词取自提供的《基本情報技術者（FE）》词库。分类读取拼写，归一化后去重。同一个词可以属于原有分类与「IT技术」，公共词库总数按拼写去重。

`public/lexicon-it-details.json` 按片假名提供中文释义、可匹配的英文义项和英语词源，现有公共释义优先。同一英语词源按拼写合并，缺少音标时可使用 FE 资料的已有音标。该文件以 JMdict 和 Tomoshi 的义项为优先，筛选与 IT 语境相符的释义。`[g]` 表示无法匹配相符词典义项时，参考 FE 资料按技术语境补写或改写的中文释义。

增补词条时可修改拼写数组并补充相应释义。两个文件均参与离线缓存与公共词库合并，上游定期刷新重建基础词库。

## 中文释义与英语音标

- 简体中文释义主要来自 [Tomoshi（Y1Z）开放词典 2026-11-16 的 zh_defs](https://github.com/tomoshi-app/tomoshi-dict-data/releases/tag/v2026-11-16)，该数据基于 JMdict，按 CC BY-SA 4.0 授权。本站按片假名拼写和英文义项筛选、合并释义，补写来源没有覆盖的义项。
- 人地名的中文名称参照 [Wikidata](https://www.wikidata.org/wiki/Wikidata:Licensing)（CC0）、[GeoNames](https://www.geonames.org/export/)（CC BY 4.0）及常用译名，按原名称和日文表记匹配。来源中可明确识别的地名所属国家和人名简注也可用中文提供。词典的名称原文一并显示。
- 英语音标来自 [ipa-dict 的 en_US 数据](https://github.com/open-dict-data/ipa-dict)（MIT），按已有的英语词源原文完整匹配。缺少可确认音标时使用 `null`。

`public/lexicon-zh.json` 保存这些补充信息并纳入离线缓存。每个片假名词以原英文义项数组的紧凑 JSON（例如 `["cache"]`）为键保存中文释义。`englishIpa` 以小写词源原文为键保存音标。刷新可增加或修订英文义项，浏览器只给吻合的义项应用中文释义。待补项仍可查看原英文。

## 刷新

运行 python3 scripts/refresh-corpus.py 下载官方文件并复现筛选。使用 --cache 参数从同一版原始压缩包复现。每周及主分支发布时尝试更新。主分支发布遇到下载失败时使用仓库中已核验的快照，定期刷新和数据校验出错时终止当次构建。

- [EDRDG 许可与更新条件](https://www.edrdg.org/edrdg/licence.html)
- [JMdict 项目](https://www.edrdg.org/wiki/JMdict-EDICT_Dictionary_Project.html)
- [JMnedict 项目](https://www.edrdg.org/enamdict/enamdict_doc.html)
- [官方文件目录](https://www.edrdg.org/pub/Nihongo/)
- [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)
