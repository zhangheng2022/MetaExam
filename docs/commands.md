# 项目命令

在仓库根目录通过 `./tools/run.ps1` 使用锁定的 Node.js 与 pnpm。根 `package.json` 保留日常开发、检查、维护和打包入口；37 个原有测试套件归入 `tests/suites.json`，由 `tools/testing/run.mjs` 统一执行，不删减原测试步骤。

测试已分层迁移到 Vitest、Browser Mode 与 Playwright Test，新增 `component`、`coverage` 套件；隔离数据库、watch/filter、覆盖率基线与报告说明见 [测试架构](testing.md)。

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

## CI 分组与发布

`tools/ci/profiles.json` 是 CI 分组的唯一清单，套件实际步骤仍只定义在 `tests/suites.json`。新增套件须归入质量／核心／出题组卷／阅卷统计／本地维护／成品，或登记明确的手动验收理由；`test ci` 拒绝遗漏与重复归组。

在独立验证目录准备好依赖后，可以执行 `./tools/run.ps1 exec powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/ci/verify.ps1 -Profile core`，其他分组为 `authoring`、`assessment`、`maintenance`、`coverage`、`product`。执行器会启动并清理该目录的 PostgreSQL，组内串行，不能在使用中的开发数据库或同一目录并发运行。成品组还需要两种已签名安装包和 `METAEXAM_UPGRADE_BASELINE` 指向真实旧载荷。开发机不注册 Windows 服务。

质量检查保留 `test ci`、`build`、`typecheck`、`lint --max-warnings 0`、`format:check`、`test` 六个步骤；工作流通过 `tools/ci/quality.mjs` 记录耗时与完成证据。所有套件成功后输出 `TEST_SUITE_COMPLETE`，非零退出、缺少完成标记或数据库清理失败均不得通过。

Actions“项目检查”手动输入 `full=true` 追加核心、出题组卷、阅卷统计、本地维护和覆盖率五组回归；“Windows 发布”仅有 `mode`、`baseline_run_id`、`resume_run_id`。使用说明和权限见 [发布手册](github-release.md)。
