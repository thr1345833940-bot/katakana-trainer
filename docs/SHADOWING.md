# 跟读・听写材料

从主导航选「跟读听写」。内置的 20 条材料包含幕末史、科学、法律、文学、生活叙事。搜索框覆盖正文、译文、知识锚点、表达及出处。勾选「只搜语法与表达」后可跨批次检索，例如「〜わけでは」会找出两个批次的相关表达。可将结果保存为复习集合，打开任意条目后按集合顺序切换。

学习模式默认展开译文、知识锚点和主要表达。跟读展示日语正文和同步高亮，折叠提示。背诵可主动检查原文。听写在提交或主动查看前隐藏日语标题、正文及详情，预先查看会记录在本次作答里。整段与每句话分别保存听写草稿。

打开材料后正文在全屏阅读区滚动，播放栏留在底部。「循环次数」直接选择不循环、额外重播次数或不限循环。「播放设置」包含 0 至 60 秒的循环间隔、速度、整段或单句和列表连播。跟读模式的播放范围只有「整段」和「单句」。选择「单句」后点正文中的句子即可播放，也可直接点正文切到单句。有限次数播完后，列表连播才会开启下一条整段。等待阶段可按暂停冻结倒计时，继续时恢复剩余时间。切换材料或重新打开时，系统重新计算该条目的循环次数。

内置 MP3 按需播放。要离线使用两批原始音频，可在联网时导入原资源 ZIP。匹配内置音频的 SHA-256 和原文时，保留发布版的时间轴。ZIP、进度、收藏、熟练度和复习集合存入当前浏览器工作区，不参与云同步或片假名训练的 JSON 备份。

## 批次结构

- `public/shadowing/catalog.json` 列出内置批次。每个批次保存 `manifest.json`、原始 MP3、`ja.txt` 和 `zh.txt`。
- 批次格式为 `katakana-shadowing-batch` v1。每个批次包括 `batchId`、`theme`、`title`、音频文件名、来源、摘要及总时长。条目稳定键为 `batchId/id`，条目可单独指定 `theme`。
- 条目保留独立的 `anchors`、`expressions`、`tags` 筛选字段。完整解释留在 `studyDetails`。可提供知识锚点、语感与语法说明、补充知识，以及 `grammar`、`collocations`、`vocabulary` 各组。条目支持 Markdown 多行文本、列表、强调和链接。出处支持来源类型、作者、作品、年代、定位和链接。
- 日语标题可选 `titleFurigana`，正文可选 `furigana`。两者都是 `{start, end, reading}` 数组，区间从 0 开始，以 Unicode 码点计数，右端不含；`reading` 使用平假名。它们仅作展示标记，不插入或改写 `title`、`ja`，因此不会使句子时间轴偏移。注音开关状态随条目本机保存；听写在提交或主动查看答案前不渲染原文、标题或注音。
- 原始候选 `startSec/endSec` 和 FFmpeg 停顿留在原位置。新 `timeline` 保存段落播放范围、模型语音范围、句子及可选分词时间轴。时间以相对于整份音频的秒数表示。字符区间以段落内 Unicode 码点计数，右端不含。播放应用使用 `playStartSec/playEndSec` 给句子保留短余量，句子不可用时回退到整段。
- 导入兼容 `shadowing-test-fixture` v1 和正式批次 v1。新批次使用不同的稳定批次 ID。时间轴和正文应以同一份音频为准。

## 播放片段与后台

内置段落及句子 MP3 位于各批次的 `clips/条目编号/`。整段使用 `all.mp3`，句子从 `s1.mp3` 开始。新增批次或修改时间轴后，用 `python3 scripts/prepare-study-clips.py` 从原 MP3 重建。脚本使用 FFmpeg 和 FFprobe 按采样位置裁切，原录音继续作为资源输入。导入的 ZIP 在设备上裁切并通过独立音频文件播放，播放器会缓存最近解码的批次。

独立音频由浏览器处理播放终点和无间隔的不限循环。有限循环和跨条继续由媒体结束事件驱动，有间隔时根据剩余时间安排下一遍。若系统在等待时冻结网页，回到前台时会重新核对等待时间。系统媒体控件使用 Media Session，听写材料始终在系统界面显示编号。

## 在 Mac 预处理新批次

复用公共开发上下文 `~/Developer/dev-context/setup/speech-timeline.md` 和 `~/Documents/ChatGPT/开发/qwen3-tts-local/tts`。本次使用 Qwen3-ForcedAligner 0.6B MLX 8bit 固定快照 `0e1a68e91d815300c7c9754b2a7639378b23db15`，原 MP3 直接复制。已有 Qwen3-TTS 12Hz 1.7B 可为新增材料生成日语音频。例如 `tts batch --source article.md --language Japanese --output output/render`。网页运行时只读取静态资源。

使用已有 Qwen3 虚拟环境的 Python 运行下列命令。为新批次准备与原文对应的长停顿候选区间。脚本校验日中原稿和停顿，生成模型片段窗口并将产物写到指定目录。先在独立输出目录核验新批次，然后将目录加入现有目录清单。

~~~sh
tts_root="$HOME/Documents/ChatGPT/开发/qwen3-tts-local"
"$tts_root/tts" python scripts/prepare-shadowing.py pack.zip output/shadowing \
  --work output/alignment-work --audio-source ElevenLabs
~~~

首批资源复算得到 18 处停顿，与附件一致。20 段保留两侧余量，36 个段间切点内侧 50 ms 的 RMS 介于 −90.3 和 −80.8 dBFS。模型聚合语音边界和候选边界的最大偏差为起点 0.290 秒、终点 0.380 秒。38 句通过结构、时长和先后顺序检查。15 个零时长分词保留标记，首版用句级高亮。强制对齐和静默复核用于判断播放边界，发音和漏读仍需逐句听审。
