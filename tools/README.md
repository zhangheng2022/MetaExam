# 开发工具目录

根目录保留两个稳定 PowerShell 入口：`bootstrap.ps1` 准备锁定工具链，`run.ps1` 使用项目 Node/pnpm 执行命令。它们仍从仓库根目录调用，不修改系统 PATH。

| 目录    | 内容                                                                                      |
| ------- | ----------------------------------------------------------------------------------------- |
| dev     | `start.mjs` 编排 API／Worker／Vite／Electron；`database.mjs` 管理开发 PostgreSQL 普通进程 |
| testing | `run.mjs` 分发专项测试，分类与步骤定义在 `tests/suites.json`                              |
| ci      | 云端构建、签名、真实旧包基线、受限权限验证和发布工具                                      |

日常使用 `./tools/run.ps1 dev`、`db:start`、`test --list` 等稳定命令，无需直接执行内部文件。开发和测试入口从自身位置解析仓库根目录；移动时需同步检查启动子命令和测试引用，不能依赖调用者工作目录。

开发启动链、文件监听与进程退出行为保持原样；不注册或控制开发机 Windows 服务。完整命令见[命令说明](../docs/commands.md)。
