# Study Code

**当前版本：0.2.8 · macOS**

Study Code 是一个用来读项目、理解代码改动的 macOS 应用。左边看源码，中间看导图，右边可用 Codex 提问或建议修改。

- **项目导图**：查看项目结构、逻辑流程和函数调用。Python 和 Kotlin 支持从可识别的入口画出常见分支、循环和提前返回。
- **运行回放**：内置示例可切换测试用例，只高亮该次运行走过的路径。普通项目的静态分支图不是运行记录。
- **代码学习**：查看改前和改后，确认后才写入文件；可在「学习记录」回看。

生成导图只读取本地已保存的源码，不运行项目，也不消耗 Codex 额度。右侧在线问答和改代码需要本机 Codex CLI 和 ChatGPT 登录。

![Study Code 0.2.8 的分支总览](docs/branch-overview.png)

## 从源码安装

[下载 0.2.8 源码 ZIP](https://github.com/pbr2002/CodeTrail-Learn/archive/refs/tags/study-code-0.2.8.zip)。需要 macOS 13 或更新版本、Apple Silicon Mac 和 Apple 命令行工具。解压后，在项目根目录执行：

```sh
/usr/bin/python3 -B build_mac.py
open "dist/Study Code.app"
```

首次打开后选 `example` 文件夹，进入「项目导图 → 逻辑流程」。点节点在左边对照源码，点「运行回放」查看一轮实际走过的路径。

- [桌面版完整使用说明和测试步骤](STUDY-CODE.md)
- [旧版网页阅读器和 IDEA 联动说明](LEGACY.md)

[MIT 许可证](LICENSE)
