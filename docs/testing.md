# 测试架构与质量门禁

本次迁移以 `afc45801a3bca4b42ef2b4bbfa1ee0b55e3c27fc` 为旧入口基线，数据库仍为 V12，生产 CommonJS 构建、Fastify、Node 24、pnpm 10、Vite 8 均保持不变。新增工具只安装在根开发依赖，测试配置使用 ESM。

## 分层与入口

| 目录                | Runner                                    | 边界                                                |
| ------------------- | ----------------------------------------- | --------------------------------------------------- |
| `tests/unit`        | Vitest                                    | 领域规则、校验、评分、依赖故障、runner 和覆盖率门禁 |
| `tests/integration` | Vitest、PostgreSQL、Fastify inject        | 真实应用初始化、会话、权限、事务、迁移、竞争和幂等  |
| `tests/component`   | Vitest Browser Mode、vitest-browser-react | 在本机 Edge 中验证真实 React/Ant Design 交互        |
| `tests/e2e`         | Playwright Test                           | 真实登录、业务跨页流程、HTTP 与 Vite 冷缓存         |
| `tests/desktop`     | Playwright Test、Electron                 | 窗口、IPC、维护及真实 API/Worker 生命周期           |
| `tests/system`      | 原 Node/PowerShell 专项                   | 安装、签名、服务、实际载荷与 CI 实现                |
| `tests/support`     | 共用资源与业务 fixture                    | 隔离数据库、应用、浏览器、子进程、业务数据工厂      |

原有套件名称保留在 `tests/suites.json`。根调度器仅选择步骤、传递参数和验证结果，不负责重新实现测试发现或生命周期。套件和子进程直接使用分层目录中的真实入口，fixture 从 `tests/support` 引用，不保留旧路径转发文件。PowerShell 专项也归入 `tests/system`。`tests` 根目录仅保留 `suites.json`、`migration-map.json`、`coverage-baseline.json`、`tsconfig.json` 四个配置／清单文件；旧文档中的直接脚本路径通过迁移清单查找新位置，日常使用具名套件入口。

```powershell
./tools/run.ps1 test                 # 默认 unit
./tools/run.ps1 test --list
./tools/run.ps1 test component
./tools/run.ps1 test questions       # 业务集成 + 对应 Web 流程
./tools/run.ps1 test coverage        # 全部可采集层 + 源码完整性/覆盖率门禁

# runner 的 watch/filter 走相同工具链；交付仍须执行一次性套件
./tools/run.ps1 exec vitest --project unit
./tools/run.ps1 exec vitest run --project integration tests/integration/auth.test.mts
./tools/run.ps1 exec playwright test tests/e2e/grading-ui.spec.mts
```

组件和 Web 统一使用 `msedge` channel，不下载另一个 Chromium。生产构建不能替代 `test web-dev`。框架版本固定：Vitest、coverage-v8、browser-playwright 5.1.2，vitest-browser-react 2.3.0，Playwright Test 与原 Playwright 同为 1.65.1。

## 资源隔离与失败处理

集成场景使用 `isolatedDatabase()` 创建独立的随机命名 PostgreSQL 数据库和临时配置目录，不清空开发库。共享业务 fixture 在此基础上构造账号、组织、题目和考试。一个具名完整生命周期允许顺序执行步骤，独立测试之间不复用前一个测试产生的数据。

本地可显式启动专属测试 PostgreSQL，避免改写开发连接配置：

```powershell
./tools/run.ps1 exec node tools/testing/database.mjs start
$env:METAEXAM_CONFIG = (Resolve-Path .local/test-cluster/config.json).Path
try {
  ./tools/run.ps1 build
  ./tools/run.ps1 test coverage
} finally {
  ./tools/run.ps1 exec node tools/testing/database.mjs stop
  Remove-Item Env:METAEXAM_CONFIG
}
```

专属集群仅使用 `.local/test-cluster`，随机凭据写入受限本地配置；遇到无归属或不完整目录拒绝初始化，不修复或接管开发数据。测试完停止该集群；保留其配置和空集群供下一次显式启动。CI 继续使用每个独立 runner 的现有数据库生命周期。

`ResourceScope` 按逆序释放资源并保留全部清理错误。Vitest 的结束钩子、Playwright 自动 fixture 在超时后仍执行清理。资源在异步启动前登记，所以超时后才完成启动的应用/浏览器也会被关闭。子进程只追踪本场景启动的实例。数据库创建部分失败会关闭连接、删除本次库并移除本次临时目录；清理失败以测试失败报告，不吞掉错误。

测试应用复用真实 `createApp`，通过 Fastify inject 验证请求；没有另造测试权限、内存数据库或内存会话。应用监听动态端口。现有时钟参数、设备采集接口和维护服务适配器继续用于可控故障；真实 HTTP、Cookie、API/Worker 重启及 Electron 仍由进程测试覆盖。

单元最多 4 worker，组件最多 2。业务集成默认串行，其中维护流程必须独占；已隔离业务可以显式用 `--fileParallelism --maxWorkers 2`。Web 可显式 `--workers=2`；包含备份恢复的 `experience-acceptance` 单独串行，批量 Web 命令用 `--grep-invert 'experience-acceptance：'` 后另跑该套件。Electron 和系统专项保持单 worker/串行。所有 runner 不自动重试。单元/组件 30 秒，集成/Web/Electron 180 秒，资源钩子 60 秒；浏览器普通操作和子进程停止上限 10 秒，页面导航 30 秒。备份内的独立进程有 60 秒局部上限，不扩大全部用例超时。

## 覆盖率与证据

V8 归并单元、进程内集成和组件结果。CJS dist 仅作为执行输入参与 sourcemap 映射，最终统计只接受 `apps/*/src`、`apps/*/renderer` 和 `packages/*/src`；Web 编译 bundle 不重复统计。门禁逐文件核对全部手写 TS/TSX，不能通过修改 include 遗漏源码。声明文件不计入。

单元与集成项目都将 Node CJS dist 交给 Node 原生加载，避免同一编译模块再次经过 Vite 转换造成覆盖点重复。源码与 dist 均保留在 V8 采集范围内，按 sourcemap 归并到手写源码；不得把这项加载设置改成源码覆盖率排除。

`domain`、`contracts` 各自的行/语句/函数至少 90%，分支至少 80%。其他包也逐项比较 `tests/coverage-baseline.json`，两位小数向下截断，不得下降。基线按覆盖点数量加权计算，不能平均文件百分比。缺失源码、包、非法计数或指标下降都会失败。

基线只允许本地显式更新，CI 只验证、不重写：

```powershell
./tools/run.ps1 exec vitest run --coverage
./tools/run.ps1 exec node tools/testing/coverage.mjs --update
```

`--initialize` 仅在不存在基线时可用，`--update` 也不能降低已有指标。新增包须显式加入基线。浏览器 E2E、Electron 和独立子进程未采集的执行不计入；因此 Web、管理器和 Worker 的覆盖率较低仍如实保留。不要将流程通过数当作源码覆盖率。

每个框架步骤输出独立 `artifacts/test-results/<随机 ID>/result.json` 与 `junit.xml`，包含用例名称和通过计数，不含异常正文、stdout、会话或网络载荷。Playwright 工作目录另用 `artifacts/playwright-results`，避免下一个步骤清空前一步证据。覆盖率本地报告在 `artifacts/coverage`。

只有 runner 非零退出为零、用例数大于零、全部通过、零跳过、零未处理错误且清理完成，调度器才输出 `TEST_SUITE_COMPLETE`。`.only`、意外 skip、超时、清理异常和未处理异常有真实子进程故障测试。开发者显式 `--list` 只用于查看，不能作为一次套件通过。

CI 新增独立 `coverage` 分组，component 归入 core。检查摘要纳入配置、基线、迁移清单和调度器。发布候选要求同源码 SHA、同检查摘要的 coverage 成功证据。旧验证源缺少当前测试依赖时明确失败，不能在 resume 中改写旧包或偷偷替换锁文件。CI 仅上传脱敏计数/JUnit/coverage-summary 与原有合成截图白名单，不上传 trace、运行配置或网络数据。

所有 TS 测试、fixture、配置进入 strict 检查；新增 JS 调度/报告/覆盖率工具采用 JSDoc + `@ts-check`。保留的系统 JavaScript 专项继续走 ESLint 和真实执行检查，PowerShell 走专项执行。测试及工具统一格式检查，上游 skills 保持原样。

## 迁移对照与验收边界

逐文件对照在 `tests/migration-map.json`：11 个原单元文件、26 个业务集成文件、15 个 Web 文件、9 个 Electron 文件，以及 10 个 support、32 个 system 文件（含 2 个 PowerShell 专项）。记录旧路径、新路径、原断言数量及旧源码 SHA；清单测试防止丢入口、残留旧入口或减少原断言，套件自检覆盖自动分组及手动专项的实际文件路径。迁移中把 questions/papers/exams/attempts/grading 的历史迁移场景与业务生命周期分开，reports 的缺考路径独立，每个场景使用自己的库。

关键风险对应场景：

| 风险                                               | 具名用例位置                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------- |
| 权限越界、整批回滚、历史数据保护                   | integration/management、lifecycle、questions、papers、exams             |
| 重复提交、评分幂等、答案版本冲突                   | integration/attempts、admissions、grading；component/assessment         |
| 维护失败与恢复                                     | integration/backup-workflow、backup、upgrade；desktop/backup-ui         |
| 强制改密、未保存、导入显式确认、阅卷输入、维护禁用 | component/identity、unsaved-changes、imports、assessment、diagnostics   |
| 初始化/中途失败、并发隔离、超时/清理失败           | integration/isolation；unit/resources、runner-timeouts、runner-failures |

迁移前默认 unit 实测 42 条通过、零跳过，约 6 秒。原开发库密码与本地配置不匹配，因此集成基线先记录该前置条件失败，再用专属集群完成迁移回归，未修改开发账号。各阶段测量与最终结果见 [迁移验收记录](testing-migration-validation.md)；旧系统/成品脚本的执行前置条件仍有效。

本次不打包、不推送、不发布，不变更数据库版本。真实客户安装、Windows 服务/UAC、重启、旧载荷升级、正式签名与完整考试容量仍须独立环境验收；本地普通进程及模拟服务适配器不能替代。
