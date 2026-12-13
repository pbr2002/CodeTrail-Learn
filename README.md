# CodeTrail Learn

**一行一行跟着读，跨文件也找得到回来的路。** 一个中文离线代码阅读器，给能读懂简单函数、却容易在项目里跟丢的人。

Open `index.html` in a modern browser. Explore local code, trace likely calls, and build a guided reading tour. The interface and built-in lesson are in Simplified Chinese. No installation, account, API key or server is required.

## 两分钟上手

[下载项目 ZIP](https://github.com/pbr2002/CodeTrail-Learn/archive/refs/heads/main.zip)，解压后双击 **index.html**。如果浏览器显示源码，先把文件保存到电脑，再用浏览器打开。

**第一次用？** 点「新手练习」，只看一行代码里标黄的词，选一个答案。答错可以再试，答对后点下一步。三题带你分清“列出候选模型”“约定模拟回应”和“发出请求”。点「示例精读」可以随时跳过练习。

**想读自己的项目？** 点「打开自己的代码」或右上角「打开代码」，选择文件夹，或选语言、粘贴一个完整函数后点「阅读这段代码」。点击想读的函数，再点「带我读这个函数」。顶部每次只给一个阅读任务。路线按函数名静态推测，具体业务解释可以配合项目内的 AI 助手完成。

## 更多用法

1. **示例精读**。选“A 超时，改用 B”，按右方向键走到第 4 步。先预测已经发出了几次请求，再点选答案。用左右键或下方按钮前进、后退。点文件名可以暂停查看，点“回到当前步”继续。
2. **观察变化**。切换“变量快照”“调用栈”“执行日志”，比较 401、429 和最后一项失败时的分歧。内置五条路线共 102 个教学快照，展示关键状态，省略部分语句。进度条可回看任一步。
3. **项目地图**。点“打开代码”，选一个小目录、多个源码文件，或粘贴代码。先搜入口函数，在“文件关系图”查看它可能依赖的文件。点右侧函数可进入候选定义，点“回到上一处”返回调用行。
4. **从这里生成阅读路线**。选中函数，点「带我读这个函数」后，按定义、调用点、候选函数、原返回位置生成短导览。每次最多跟四个不同的直接调用。遇到同名候选先自己核实。可手动点行并“记下这一步”。
5. **续学**。内置示例可复制续学卡。个人项目请在刷新或换项目之前点“导览 → 导出 JSON”。下次选择相同目录，再把 JSON 内容粘贴到“导览”里。导览是行号书签，源码变化后请重新核对。

## 配合 AI

选择项目代码行，点“生成 AI 导读提示词”，检查内容再复制给已获准访问该项目的助手。提示词带相对路径、行号和可能的函数名。工具本身不连接模型。想要更具体的解释时，在同一对话发送“生成导览”，将助手返回的纯 JSON 数组粘贴到导览窗口。

示例文件可使用以下两步。目录导入路径从所选文件夹内部开始，单独选择文件时使用文件名。

```json
[
  {"file":"RouteTest.kt","line":4,"note":"这里是在登记预期还是发送请求？"},
  {"file":"RouteTest.kt","line":8,"note":"哪些参数传给了服务？"}
]
```

## 原理和限制

- 支持 Kotlin、Python、Java、JavaScript 和 TypeScript 常见函数定义。使用文本规则屏蔽部分注释和字符串，按函数名推测调用。重载、接口分派、依赖注入、嵌套函数、多行签名和特殊语法可能造成误报或漏报。文件关系图仅显示当前文件两侧各至多八个直接邻居。它不代表整个项目的真实运行时调用栈。
- 导入的代码只在本页内存里处理，未执行。教学模拟仅适用于内置 Kotlin 示例。页面无网络请求，浏览器如允许，会在 localStorage 保存示例场景和步骤编号。导出的文件含路径、行号和笔记，分享前请检查敏感信息。
- 适合小模块。每次最多 500 个文件、合计 8 MB、单个 400 KB、7000 行，跳过包含 8000 字符以上长行的文件、常见生成目录和隐藏路径。多选同名文件时仅保留首个，建议改用目录导入。使用 UTF-8。某些移动浏览器不支持选择文件夹，可以改为多选或粘贴。
- 全部练习均为虚构。模拟服务使用 0 标识超时，0 不是 HTTP 状态码。教学快照为预设讲解，可通过独立运行 Kotlin 示例比较最终结果。

## 开发与验证

源码在 `src/`。修改后用 Node.js 20 或更新版本重新生成单文件。无需 npm install。

```sh
node build.mjs
node tests/check.mjs
```

可选，使用 Kotlin 2.4 和 JDK 在本地运行教学示例。

```sh
kotlinc example/*.kt -include-runtime -d lesson.jar
java -jar lesson.jar
```

预期五组结果依次为 A、B 成功返回 OK，A 成功返回 OK，A、B 成功返回 OK，A、B 后停止于 503，仅 A 后停止于 401。

- `src/analysis.js` 负责静态索引和导览验证。
- `src/intro.js` 定义三个新手练习，`src/walk.js` 生成教学场景与快照。
- `src/app.js` 负责文件读取、导航、图形和导览。
- `src/page.html` 与 `src/styles.css` 定义界面。构建时内联示例与许可文本。

设计灵感来自 [Understand Anything](https://github.com/Egonex-AI/Understand-Anything) 的关系探索、[CodeTour](https://github.com/microsoft/codetour) 的代码导览和 [Python Tutor](https://pythontutor.com/) 的执行可视化。本仓库独立实现，不依赖这些工具。

## License

[MIT](LICENSE) · Copyright (c) 2026 pbr2002
