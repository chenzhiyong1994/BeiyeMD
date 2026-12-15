<div align="center">
  <img src="docs/social/beiyemd-cover.png" width="100%" alt="北页 · BeiyeMD">
  <p><strong>Markdown，打开就能写。</strong></p>
  <p>在 Windows 和 macOS 上直接读写本地文件，无需注册或导入。</p>
  <p>
    <a href="#下载"><strong>下载 v2.0.0</strong></a> ·
    <a href="#使用指南">使用指南</a> ·
    <a href="#从源码启动">从源码启动</a> ·
    <a href="https://chenzhiyong1994.github.io/BeiyeMD/?lang=zh">项目主页</a> ·
    <a href="README.md">English</a>
  </p>
</div>

## 下载

| 系统 | 适用设备 | 安装包 |
| --- | --- | --- |
| Windows 10+ (x64) | 64 位 Intel 或 AMD 电脑 | [BeiyeMD-Setup-2.0.0-Windows-x64.exe](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/BeiyeMD-Setup-2.0.0-Windows-x64.exe) |
| macOS 13+（arm64） | Apple 芯片 Mac（M 系列） | [BeiyeMD-2.0.0-mac-arm64.dmg](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/BeiyeMD-2.0.0-mac-arm64.dmg) |
| macOS 13+（x64） | Intel 芯片 Mac | [BeiyeMD-2.0.0-mac-x64.dmg](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/BeiyeMD-2.0.0-mac-x64.dmg) |

[查看 v2.0.0 发行说明](https://github.com/chenzhiyong1994/BeiyeMD/releases/tag/v2.0.0) · [下载 SHA256SUMS.txt](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/SHA256SUMS.txt)

Windows 版未使用商业代码签名，macOS 版**未经 Apple 公证**。首次打开时系统可能提示或拦截。请先核对下载来源和 SHA-256 校验值，Mac 用户可参阅 [macOS 安装说明](docs/macos-installation.md)。

## 使用指南

打开一篇 `.md`，直接在**排版**视图里修改文字。需要核对图片路径、链接或语法时，切到**源码**即可编辑完整 Markdown。界面支持简体中文、繁體中文和 English。

![北页多文档工作区](docs/screenshots/beiyemd-workspace.png)

### 一边查资料，一边写正文

1. **打开资料。** 用侧栏的「新建」和「打开」把文件放在同一窗口。也可以点右上角 **••• 文档操作 → 打开文件夹…**，在侧栏逐层展开目录。顶部「文件」菜单的新建和打开会另开窗口。
2. **找到段落。** 按 `Ctrl + P`（macOS 用 `Cmd + P`）搜索文件名和当前窗口已打开文档的正文。在排版视图中，按住 `Ctrl` 或 `Cmd` 点击相对 Markdown 链接，即可打开目标文档。文内的标题链接可以直接点击。
3. **对照修改。** 选择 **••• 文档操作 → 双文档对照**，在右侧选一篇只读参考文档，单独切换预览或源码。要改参考文档，点击「交换文档」。窄窗口下两篇文档上下排列。

切换文档时，北页会保留各自的草稿、光标和滚动位置。常用文件可以固定在侧栏，或在组内拖动排序。要在下次打开文件时接着读，可开启 **文件 → 记住文件阅读位置**。此选项默认关闭，关闭后会清除本机的位置记录。

### 写长文

- **组织章节。** 大纲会跟随阅读位置，可以折叠层级、跳到标题。长文的源码视图按需绘制可见区域附近的正文和行号，查找替换仍覆盖全文。特大文档会优先以源码打开。
- **插入内容。** 在排版视图的空段落输入 `/`，插入标题、待办、表格、图片、代码块或公式。选中文字即可添加格式和链接。
- **调整阅读体验。** 打开 **Aa 阅读设置**，从六种主题中选一种，调整字体、字号、行距和正文宽度，也可以开启只读模式或打字机滚动。进入专注模式后，按 `Esc` 退出。

### 文件在别处改了怎么办

| 当前状态 | 北页会怎样处理 |
| --- | --- |
| 没有未保存的修改 | 自动载入磁盘上的新内容。点击「外部更新已同步」，可逐处查看变更前后的差异。 |
| 还有未保存的草稿 | 保留草稿。点击「磁盘版本有改动」，可逐行比较两个版本。保存前会再次核对原文件，发生冲突时可另存副本、确认覆盖或取消。 |
| 原文件被移动或删除 | 可另存副本，或在原路径重新创建文件。 |

**文件 → 保留本地崩溃恢复草稿** 默认开启。北页会定期将每份文档的最新草稿写入本机用户数据目录的 `recovery/`。异常退出后，下次启动可恢复为未保存的副本，原文件保持不变。保存、放弃修改或关闭该设置会清理相应草稿。最后几次输入可能还没写入恢复文件，请照常保存。

### 分享文档

从 **••• 文档操作** 导出 PDF、HTML 或 PNG 长图，也可以复制富文本。需要把源文件交给别人时，选择「打包文档与图片」。北页会新建文件夹，复制 Markdown 和本地图片，并更新副本中的图片路径。外链图片仍依赖原网址。

## 常用快捷键

macOS 上请用 `Cmd` 代替 `Ctrl`，用 `Option` 代替 `Alt`。

| 操作 | 快捷键 |
| --- | --- |
| 在新窗口新建 / 打开 | `Ctrl + N` / `Ctrl + O` |
| 快速打开 / 显示或隐藏侧栏 | `Ctrl + P` / `Ctrl + Shift + B` |
| 关闭文档 / 重开最近关闭的文件 | `Ctrl + W` / `Ctrl + Shift + T` |
| 返回 / 前进 | `Alt + ←` / `Alt + →` |
| 查找替换 / 切换专注模式 | `Ctrl + F` / `Ctrl + Shift + F` |
| 保存 / 另存为 / 全部保存当前窗口的文档 | `Ctrl + S` / `Ctrl + Shift + S` / `Ctrl + Alt + S` |
| 撤销 / 重做 | `Ctrl + Z` / `Ctrl + Shift + Z` |
| 排版时粘贴为纯文本 / 按 Markdown 粘贴 | `Ctrl + Shift + V` / `Ctrl + Alt + V` |
| 插入公式 / 排版时切换待办状态 | `Ctrl + Shift + E` / `Ctrl + Enter` |

重新打开已关闭的文件会读取当前磁盘内容。已放弃的修改和从未保存的文档无法通过这个操作找回。

## 从源码启动

需要 Node.js 22.12 或更高版本。

```bash
git clone https://github.com/chenzhiyong1994/BeiyeMD.git
cd BeiyeMD
npm ci
npm run dev
```

## 验证

```bash
npm test
npm run check:workspace-ui
npx tsc -p tsconfig.main.json --noEmit
npx tsc -p tsconfig.preload.json --noEmit
npx tsc -p tsconfig.renderer.json --noEmit
npm run build
npm run check:find-replace-ui
```

`check:workspace-ui` 静态检查工作区结构。最后一步需要桌面环境，使用临时用户数据目录启动构建后的应用。依赖变化后运行 `npm run legal:notices`，核对两份第三方声明。详见[验证指南](AGENTS.md#最小验证)。

如需检查性能，运行桌面检查时设置 `BEIYEMD_BENCHMARK=1` 可测量源码输入耗时。构建后运行 `node scripts/check-workspace-performance.mjs` 可测量启动和切换耗时，观察反复打开、关闭文档时的内存变化。

## 打包与发布

`npm run dist` 会生成第三方声明、构建应用并打包到 `release/`。Windows 使用 `npm run dist:win` 生成 x64 安装包，macOS 使用 `npm run dist:mac` 生成两种架构的 DMG。也可用 `npm run dist:mac:arm64` 或 `npm run dist:mac:x64` 单独构建。详见[打包配置](electron-builder.yml)。

推送 `v*` 标签会触发[发布工作流](.github/workflows/release.yml)，使用 `docs/releases/<标签名>.md` 作为发行说明，发布安装包和 `SHA256SUMS.txt`。在分支上手动运行只生成构建产物。`main` 上的 `docs/` 变更由 [Pages 工作流](.github/workflows/pages.yml) 单独发布。

## 许可

北页采用 [MIT 许可证](LICENSE)。安装包中包含[第三方依赖许可](THIRD_PARTY_NOTICES.txt)和构建时生成的 Electron 组件许可文件 `ELECTRON_THIRD_PARTY_NOTICES.html`。
