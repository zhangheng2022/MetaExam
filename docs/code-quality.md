# GitHub 代码质量检查

## 检查与发布入口

| 入口              | 触发                                    | 执行内容                                                     |
| ----------------- | --------------------------------------- | ------------------------------------------------------------ |
| 项目检查          | PR、master push、手动                   | 质量六步骤与核心回归；手动 `full=true` 追加三个完整业务组    |
| CodeQL 质量与安全 | PR、master push、每周一 UTC 02:23、手动 | JavaScript/TypeScript 与 Actions 扫描                        |
| Windows 预发行    | 仅 master 手动                          | 补齐可信检查、完整回归、两种签名包、成品验证、候选封存／发布 |

公共实现位于 `_quality.yml`、`_regression.yml`、`_codeql.yml`，工具准备复用 `.github/actions/setup`。质量步骤独立执行 `test ci`、`build`、`typecheck`、`lint --max-warnings 0`、`format:check`、`test`，每步记录耗时。

质量、核心和覆盖率在独立 runner 上同时开始。手动全量检查同时调度三个额外业务组。

独立 `coverage` 任务在 PR/push/发布执行，component 归入 core。V8 按包基线、完整源码清单和两类严格 runner 结果规则见 [测试架构](testing.md)。发布候选必须具有 coverage 成功证据；配置、基线、迁移清单和调度器均纳入检查摘要。用例计数和脱敏 JUnit 独立保留，禁止用零用例或意外跳过产生成功结果。

## 固定分组

`tools/ci/profiles.json` 引用 `tests/suites.json`，不另造套件命令。新增套件必须登记且只归属一次，手动专项须说明理由；`test ci` 检查遗漏和重复。

| 分组     | 套件                                                                                                                                 | 时机            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------- |
| 核心     | integration、m1、management、attempts、http-network、web-dev、ui、component                                                          | PR、push、发布  |
| 覆盖率   | coverage                                                                                                                             | PR、push、发布  |
| 出题组卷 | lifecycle、questions、imports、papers、exams、form-experience                                                                        | 发布、手动 full |
| 阅卷统计 | grading、reports、pilot、experience-acceptance                                                                                       | 发布、手动 full |
| 本地维护 | backup、manager-services、manager-exit、desktop、diagnostics、license-manager                                                        | 发布、手动 full |
| 成品     | compatibility、prerequisites、installer-result、installer-startup、install-repair、upgrade、issuer、signing、package、issuer:package | 打包后、续发布  |

`dev` 临时修改源码需独占；`pilot-load` 保持显式负载专项；`db-restart` 和实际 `installer` 有独立环境前置条件，理由登记于清单。普通分组不掺入这些专项。

三个完整业务组各用独立 Windows runner，最多三个同时运行，各组内部串行、独立启动与清理 PostgreSQL。浏览器测试使用现有 Edge，启动前实际探测，不下载不用的 Chromium。测试使用隔离库和合成数据；受限令牌和普通权限断言不变。套件输出 `TEST_SUITE_COMPLETE` 后才算完成，进程非零、空执行、缺少必需证据或清理失败均失败。

## 结果、复用与权限

结果采用显式格式版本，`ci-*` artifact 保留 7 天；记录完整源码、运行次数、检查清单摘要、任务状态、耗时和退出码。CodeQL 用完整 Git tree 固定源代码和检查配置，每种语言分别生成证据。失败仅保留固定白名单的合成截图和脱敏结果，禁止上传运行配置、会话、数据库和密钥。

发布只复用本仓库 master push／手动的同 SHA 最新成功运行；缺证据、过期或来源不符则本次执行，最新失败不回退更早成功。详情见 [发布手册](github-release.md)。CodeQL 成功仅表示扫描和结果上传完成，不表示没有安全告警；不设置源码排除隐藏问题。扫描使用官方 `security-and-quality` 查询，当前没有 C#／PowerShell 专用分析器。

产品任务固定 windows-2025，CodeQL 固定 ubuntu-24.04。下载缓存按系统、架构、数据库／打包模式和工具链锁精确匹配，每次校验 SHA256，不缓存编译产物、数据库、node_modules 或证书。质量任务跳过数据库工具；核心及其他回归独立准备。工具锁、引导脚本或缓存配置变更时，由 master 推送触发独立缓存准备，也可手动运行“缓存可信工具下载”。缓存缺失时各任务从锁定来源下载并校验。官方 Actions 继续固定完整 SHA。

只有签名任务使用 windows-signing Secrets，只有最终发布拥有 contents:write；CodeQL 仅有扫描上传所需 security-events:write。没有 workflow_run／pull_request_target 提权执行 PR 源码。普通检查取消旧运行，发布排队。

## 处理失败

修复后重新检查，不能用 continue-on-error、排除源码或删断言将失败改为成功。当前未修改分支保护或强制合并检查，也未开通新的付费服务。GitHub runner、Windows 服务／UAC／ACL 和断电恢复需要各自环境验收，本地普通进程通过不能替代。

官方依据：[复用机制](https://docs.github.com/en/actions/concepts/workflows-and-actions/reusing-workflow-configurations)、[安全使用](https://docs.github.com/en/actions/reference/security/secure-use)、[CodeQL 配置](https://docs.github.com/en/code-security/how-tos/find-and-fix-code-vulnerabilities/configure-code-scanning/configuring-advanced-setup-for-code-scanning)。
