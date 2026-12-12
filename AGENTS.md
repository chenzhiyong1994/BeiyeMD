# 北页 · BeiyeMD

本地多文档 Markdown 编辑器。先区分桌面应用与 `docs/` 静态主页。功能和操作说明见 [中文文档](README_CN.md) 与 [英文文档](README.md)。

## 桌面应用

- 本地文件是文档的事实来源。切换文档保留未保存草稿，外部变更保持实时同步。预览默认可编辑，源码模式展示并编辑完整 Markdown。不引入账号、云同步或协作，不恢复 Slides 的新建、预览、导入或导出。
- 顶部新建和打开创建新窗口，侧栏操作只影响当前窗口。窗口与菜单见 [主进程](src/main/index.ts)，窗口内集合见 [WindowWorkspace](src/main/electron/window-workspace.ts)，单文档状态见 [DocumentSession](src/main/application/document-session.ts)。读写和监听查 [基础设施](src/main/infrastructure/)。
- IPC 变更一起核对 [共享契约](src/shared/contracts.ts)、[预加载桥接](src/preload/index.ts) 和主进程处理器。
- 渲染从 [工作区控制器](src/renderer/workspace-controller.ts) 查起。`main.ts` 仅启动，同级 `workspace-model.ts`、`workspace-view.ts`、`workspace-copy.ts` 管模型、视图和文案。编辑器与主题分别在 [editor](src/renderer/editor/) 和 [themes](src/renderer/themes/)。菜单与界面默认简体中文，保留 English 与繁體中文。

## 最小验证

- 纯说明与指引核对改动所指的路径、命令和差异。只改主页时查 [静态站](docs/index.html)、`docs/home.css` 和 `docs/home.js`，按 [Pages 检查](.github/workflows/pages.yml) 核对资源与脚本。默认简体中文，保留英文切换和语言记忆。主页直接发布 `docs/`，不作为桌面构建输出。
- 应用改动执行 `npm test`、`npm run check:workspace-ui`，对 `tsconfig.main.json`、`tsconfig.preload.json`、`tsconfig.renderer.json` 分别运行 `npx tsc -p <配置> --noEmit`，再 `npm run build`。完整命令见 [验证](README_CN.md#验证)。
- 结构检查不启动应用。窗口或编辑器交互变化还要在构建后运行 `npm run check:find-replace-ui`（需 Electron 桌面环境），在开发版核对新窗口、多选打开、侧栏切换、预览与源码切换、保存和语言切换。
- 依赖变化运行 `npm run legal:notices` 并审阅两份生成声明。打包按 [打包与发布](README_CN.md#打包与发布)、[平台配置](electron-builder.yml) 和 [发布工作流](.github/workflows/release.yml) 核对。推送 `main` 的主页变动与推送版本标签触发不同工作流。
