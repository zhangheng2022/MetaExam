# 项目命令

首次运行 `./tools/bootstrap.ps1` 准备工具链和依赖。下载中断后可直接重跑。脚本按 `toolchain.lock.json` 校验下载内容，旧缓存已损坏时才用校验通过的文件替换，原文件保存在同目录的 `.invalid` 文件中。随后用 `./tools/run.ps1 <命令>` 调用项目的 Node.js 与 pnpm，例如 `./tools/run.ps1 exec node -e 'console.log(1)'`。任务结束时启动器恢复原工作目录与 PATH，并返回子进程退出码。

| 用途             | 示例                                                                          |
| ---------------- | ----------------------------------------------------------------------------- |
| 开发             | `./tools/run.ps1 dev`、`dev:web`、`dev:issuer`                                |
| 构建与检查       | `./tools/run.ps1 build`、`typecheck`、`lint --max-warnings 0`、`format:check` |
| 默认单元测试     | `./tools/run.ps1 test`                                                        |
| 查看全部专项测试 | `./tools/run.ps1 test --list`                                                 |
| 业务测试         | `./tools/run.ps1 test questions`、`test attempts`、`test reports`             |
| 桌面与维护       | `./tools/run.ps1 test desktop`、`test backup`、`test upgrade`                 |
| 安装与交付测试   | `./tools/run.ps1 test install-repair`、`test package`、`test ci`              |
| 供应方测试       | `./tools/run.ps1 test issuer`、`test issuer:package`                          |
| 开发启动回归     | `./tools/run.ps1 test dev --startup-only`                                     |
| 数据库           | `./tools/run.ps1 db:start`、`db:migrate`、`db:stop`                           |
| 客户／供应方打包 | `./tools/run.ps1 package:win`、`package:issuer`                               |

## 专项测试

用 `test --list` 查找名称，用 `test <名称>` 运行。每个套件按清单顺序串行执行，步骤失败即返回非零退出码。套件名后的参数逐个传给最后一步。开发监听专项 `test dev` 会临时修改源码，须独占运行。隔离数据库、watch/filter 和报告的使用方法见[测试架构](testing.md)。

新增套件时更新[测试步骤](../tests/suites.json)和 [CI 分组](../tools/ci/profiles.json)，运行 `test ci` 核对覆盖。修改执行器后还需运行默认 `test`。

## 工具目录

| 目录             | 职责                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------- |
| `tools/dev`      | `start.mjs` 编排 API、Worker、Vite 和 Electron，`database.mjs` 管理普通进程 PostgreSQL |
| `tools/testing`  | `run.mjs` 分发专项测试并核验执行结果                                                   |
| `tools/ci`       | 执行分组验证、构建、签名和发布                                                         |
| `tools/security` | 本地 CodeQL 复扫与工具版本锁定                                                         |

开发和测试入口按脚本位置解析仓库根目录。调整入口时须核对开发监听链使用的 `dev:backend`、`dev:services`，以及安装构建器调用的 `test:compatibility`、`test:installer-result`、`test:installer-startup`、`test:prerequisites` 四个兼容别名。其余旧式 `test:<名称>` 命令已迁至 `test <名称>`。

## CI 分组与发布

在独立验证目录准备好依赖后，可以执行 `./tools/run.ps1 exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/ci/verify.ps1 -Profile core`，其他分组为 `authoring`、`assessment`、`maintenance`、`coverage`、`product`。执行器会启动并清理该目录的 PostgreSQL，组内串行，不能在使用中的开发数据库或同一目录并发运行。成品组还需要两种已签名安装包和 `METAEXAM_UPGRADE_BASELINE` 指向真实旧载荷。开发机不注册 Windows 服务。

各分组的触发条件、质量门禁与执行证据见[质量检查](code-quality.md)。签名和正式发布步骤见[发布手册](github-release.md)。
