# 项目命令

在仓库根目录通过 `./tools/run.ps1` 使用锁定的 Node.js 与 pnpm。根 `package.json` 保留日常开发、检查、维护和打包入口；37 个原有测试套件归入 `tests/suites.json`，由 `tools/testing/run.mjs` 统一执行，不删减原测试步骤。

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

也可通过项目 pnpm 使用 `pnpm test desktop`。旧命令 `test:<名称>` 改为 `test <名称>`；例如 `test:issuer:package` 改为 `test issuer:package`。历史验收结论与测试覆盖不因入口整理而改变。

安装构建器直接调用的 `test:compatibility`、`test:installer-result`、`test:installer-startup`、`test:prerequisites` 保留为兼容别名，全部转到统一执行器，无重复测试实现。`dev:backend`、`dev:services` 仍是开发监听链内部入口，不另造启动器。

专项测试内部按原顺序串行执行，某一步失败立即停止并返回非零退出码，不继续后续步骤。名称后的参数作为独立参数传给该套件的最后一步，沿用原 pnpm 命令链的行为；不作为 shell 命令拼接。未知名称直接失败，可通过 `--list` 查找。

分类用于查找，不会自动运行整组或全部测试。`test dev` 会临时修改源码，必须独占执行；需要数据库、真实旧包、证书或安装环境的测试仍有各自前置条件，见对应功能文档。统一入口不准备这些资源，也不跳过失败步骤。

新增测试优先扩展 `tests/suites.json` 对应分类；根 scripts 不再逐项增加别名。修改执行器后运行默认 `test` 与 `test ci`，覆盖参数、失败退出、CI 调用及现有单元测试。
