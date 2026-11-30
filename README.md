# 元考 / MetaExam

面向局域网部署的考试系统，包含账号与教学组织管理、题库导入、组卷、考试发布、学生答题、阅卷及成绩统计导出。Windows 管理器提供初始化、服务控制、连接信息、授权、备份恢复和诊断；供应方签发器独立运行。

项目采用 Node.js 24、NestJS/Fastify、React/Ant Design、Electron 和 PostgreSQL，数据库保持 V10。源码版本以 [客户配置](package.json) 和 [签发器配置](apps/issuer/package.json) 为准；操作手册、功能边界及历史交付记录统一从[文档导航](docs/README.md)查阅。

## 开发启动

`./tools/run.ps1 test web-dev` 使用隔离数据库及独立 Vite 服务，验证冷缓存登录、题库路由刷新、题目保存和试卷／考试懒加载。共享 contracts 为浏览器导出 TypeScript 源码，为 Node 保留 CommonJS 编译入口；修改包导出后需重启 Vite 以更新模块解析。背景见 [Vite 共享包规则](https://vite.dev/guide/dep-pre-bundling.html#monorepos-and-linked-dependencies) 与 [条件导出](https://vite.dev/config/shared-options.html#resolve-conditions)。

在 PowerShell 中进入本目录。项目运行时位于 `.tools`，不会替换系统 Node.js，也不修改全局 PATH。

```powershell
# 首次联网准备；已有工具时可跳过，不需要代理时省略 -Proxy
./tools/bootstrap.ps1 -Proxy http://127.0.0.1:7897
./tools/run.ps1 build
./tools/run.ps1 db:start
./tools/run.ps1 db:migrate
./tools/run.ps1 dev
```

访问 http://127.0.0.1:5173/login 。首次管理员在 Electron 中创建，首次需以 Windows 管理员身份运行客户端；步骤见 [M1 初始化与登录](docs/m1-acceptance.md)。运行状态页迁至 `/status`。API 默认 3000，PostgreSQL 默认 55432，仅回环监听。端口被占用时启动失败，不自动杀进程或换端口。配置在首次 db:start 生成的 `.local/config.json`；复制到其他位置可用进程环境变量 `METAEXAM_CONFIG` 指定。设置示例见 [.env.example](.env.example)。

日常开发运行 `./tools/run.ps1 dev`（也可在 IDE 的 package.json 中运行 dev），会编译桌面端、启动 API/Worker/Vite，并在 API 启动后自动打开 Electron 管理窗口。只开发浏览器页面时运行 `dev:web`，不打开桌面窗口。TypeScript project references 按依赖顺序监听后端及共享包，编译成功后由 tsc-watch 自动重启 API 和 Worker；编译出错时暂停后台进程，修复后自动恢复。浏览器 React 和共享 UI 源码通过 Vite 热更新；Electron 当前加载启动时构建的本地页面，修改桌面代码后需要重新运行 dev。concurrently 统一管理开发进程；Ctrl+C 关闭本次启动的 API、Worker、Vite 和 Electron，数据库单独停止：

```powershell
./tools/run.ps1 db:stop
# 从托盘退出管理器后，需要重新启动时执行（API/Worker 需已启动）
$env:METAEXAM_CONFIG = (Resolve-Path .local/config.json).Path
./tools/run.ps1 --filter @metaexam/desktop start
```

关闭 Electron 窗口进入系统托盘；双击托盘图标或重复启动恢复窗口，右键“退出管理器”才结束管理器进程。隐藏或退出均不停止独立 API/Worker。开发环境无 Windows 服务注册。

管理器默认请求管理员权限，提供服务状态、连接信息、授权与维护入口。整套服务控制和密码查看见 [连接与服务控制](docs/manager-services-024.md)，交互及托盘约束见 [本地管理器](docs/local-manager.md)。

## 工程与命令

AI 开发先读取 [AGENTS.md](AGENTS.md) 和 [官方工具与资料](docs/ai-development.md)。项目只接入官方发布或官方明确推荐的技能与 CLI，版本随依赖锁文件固定。

| 目录               | 职责                                                   |
| ------------------ | ------------------------------------------------------ |
| apps/api           | NestJS 模块、Fastify HTTP、健康检查、生产静态资源      |
| apps/web           | React + Vite 管理员、教师和学生页面                    |
| apps/worker        | 独立数据库任务消费者、维护 CLI                         |
| apps/desktop       | 沙箱 Electron、初始化向导与受限 IPC、运行状态          |
| apps/issuer        | 独立供应方签发器及本地台账                             |
| packages/contracts | 严格授权文件 schema、接口类型                          |
| packages/domain    | 完全本地 Ed25519 验签与授权规则                        |
| packages/db        | Drizzle + pg、显式迁移、设备绑定、授权持久化、任务租约 |
| packages/ui        | Web 与 Electron 共用界面                               |
| installer          | Windows 打包入口、Inno Setup、WinSW、安装维护脚本      |
| tools              | 环境准备、命令入口、开发启动、普通进程数据库管理       |
| tests              | 单元、集成、开发监听、页面、数据库重启及客户包验证     |
| provider           | 供应方安装包构建与内部测试签发，不进入客户安装包       |

统一通过 `./tools/run.ps1 <命令>` 执行。常用检查为 `typecheck`、`lint --max-warnings 0`、`format:check`、`test`；根命令见 [package.json](package.json)；专项测试使用 `test <名称>`，`test --list` 按类别列出全部测试，详见[命令说明](docs/commands.md)。按改动选择专项测试，要求见 [AGENTS.md](AGENTS.md)。

[tools](tools/README.md) 根目录保留工具链准备与命令入口，`dev`、`testing`、`ci` 分别管理开发、测试及发布工具。[installer](installer/README.md) 按 Inno、运行维护、签名与构建辅助分组；业务逻辑仍放在应用与共享包。

`test dev` 使用端口 3310/5180 验证 API、Worker、共享契约、数据库包、UI 热更新与编译错误恢复。它会临时修改源码并在结束时恢复、重新构建；请独占运行，期间不要编辑源码或同时执行其他构建/测试。UI 检查使用本机 Microsoft Edge。测试结果保存在忽略提交的 artifacts 目录。

`./tools/run.ps1 test dev --startup-only` 仅验证四个进程启动、Electron 实际 IPC 与主题、关闭窗口后后台继续运行，不执行源码改写探针。

`GET /health/live` 仅判断进程；`GET /health/ready` 校验数据库连接及迁移校验和，失败 503；`GET /api/v1/system/status` 仅回环来源可访问，返回脱敏状态。诊断任务写入/读取与停机接口还需要配置中的管理令牌；本阶段没有匿名授权导入接口。开发 Vite 也仅回环监听，生产静态页面由 API 同源托管。

## 数据与任务

项目数据库普通进程数据在 `.local/postgres`。全新安装的数据根目录为 `<安装目录>\data`，旧安装继续使用原 `%ProgramData%\MetaExam`，不自动迁移；详见[安装与维护入口](docs/installation.md)。授权、序号、任务均落 PostgreSQL。版本迁移用事务、咨询锁及校验和，重复执行安全，不在 API 启动时自动迁移。任务领取用 `FOR UPDATE SKIP LOCKED`、租约 token 和重试上限；过期租约可重领。任务包括 diagnostic.echo、题目预检和确认导入；确认导入采用整批事务及业务幂等。原始 Excel 和图片保存在配置 `home/files`，备份必须同时包含数据库与文件。

安装版数据库使用独立低权限 Windows 虚拟服务账户，应用数据库角色只有所需表的 DML 权限，初始化角色与应用角色分离。数据库口令用 Windows DPAPI LocalMachine 加密并通过文件 ACL 限制读取。管理员始终可控制本机数据；本地验签不承诺抵御管理员整体回滚磁盘或修改程序。

## 本地授权

本地管理器已支持授权文件操作：以 Windows 管理员身份启动 → 展开“授权维护”导出 `.mreq` 申请 → 将供应方签发的 `.mlic` 文件导入 → 核对期限、同时作答人数和功能变更 → 确认导入。整个验签过程不需要联网，取消或无效文件不会覆盖原授权。文件预览有效期 10 分钟，确认时再次校验。操作及验收详见 [本地授权维护](docs/m3-license-manager.md)，回归命令为 `./tools/run.ps1 test license-manager`。

授权完全本地验签，核对安装实例、设备、版本、序号、时间和权益，不依赖在线服务。高水位与序号不能降低。入场容量及合法入场后的续答规则已实现，见 [考生入场与答题](docs/m2-attempts.md)。

供应方日常使用独立签发器。内部测试脚本和临时密钥操作见 [provider/README.md](provider/README.md)，不作为正式签发入口，也不进入客户包。测试必须使用隔离数据库，不能改变开发账号、授权或高水位。

## 离线打包与维护

```powershell
# 首次打包时额外准备 Inno Setup、WinSW、.NET 与 VC++ 离线依赖
./tools/bootstrap.ps1 -Packaging -Proxy http://127.0.0.1:7897
./tools/run.ps1 package:win
```

环境准备统一校验 toolchain.lock.json 中的下载哈希，失败时中止，不自动改写锁文件。`-SkipDependencies` 可用于只检查和准备工具链。打包实现位于 installer/build.mjs，日常仍通过 package:win 调用；electron-builder 复用 bootstrap 准备的本地 Electron，并核对其版本，不在打包时重复下载运行时。

产物为 `artifacts/MetaExam-Setup-<版本>-win-x64-internal.exe` 及 SHA256。打包前核验工具链锁文件；Electron 由 electron-builder 输出目录，后端生产代码与生产依赖由 esbuild 封装，Inno Setup 统一生成 EXE。包内含独立 Node、React、Electron、PostgreSQL、WinSW、.NET 与 VC++ 运行库；安装后不运行 npm、不下载依赖。安装器、卸载程序和桌面主程序使用自签名 Authenticode，详见 [证书管理与测试机信任](docs/code-signing.md)。

`package:win` 拒绝覆盖已有同版本 EXE 或 SHA256；修改交付内容需递增应用版本，保留旧包用于同 buildId 续升级。构建互斥锁位于 `artifacts/.package-build.lock`，正常退出自动清理；异常退出后须确认记录中的构建进程已结束再人工处理锁，不能在构建期间删除。编译先输出暂存目录，再排他创建最终 EXE；编译失败不覆盖已交付文件。

仅在[兼容目标](docs/windows-compatibility.md)列出的独立 x64 测试机运行安装器，Server 必须带桌面体验。0.1.23 起统一局域网 HTTP，访问 `http://服务器IP:端口`；安装器仅配置应用端口、允许网段及数据库端口，不配置访问模式、域名或 HTTPS 证书。默认应用端口 3000、网段 LocalSubnet，数据库仍仅监听回环地址。HTTP 不加密登录及答题流量。旧安装自动转换及验收见 [HTTP 部署说明](docs/http-network.md)。详细步骤见 [独立环境验收清单](docs/phase1-acceptance.md)。

安装路径、维护 CLI、升级／修复及卸载重装统一见[安装与维护入口](docs/installation.md)。卸载保留数据，原目录重装复用；已有数据库禁止重新 initdb，失败维护不能通过删除标记或数据绕过。

## 本地备份与恢复

本地管理器支持同机离线备份与恢复。先停止 API／Worker，保留 PostgreSQL；以管理员身份运行管理器，在“备份与恢复”中操作。范围、恢复后果、异常回退和独立环境清单见 [M3 第二批](docs/m3-backup.md)。回归命令：`./tools/run.ps1 test backup`。

管理器“故障诊断”可在服务断连时导出脱敏 JSON 报告，见 [本地诊断](docs/m3-diagnostics.md)。历史包摘要与各批验收记录集中在[文档导航](docs/README.md)。

GitHub 两种安装包放在同一公开 Pre-release，流程见 [云端构建与发布](docs/github-release.md)。自动化验证不替代独立 Windows 环境的 UAC、ACL、实际服务、卸载重装和系统重启验收；历史批次通过不代表后续变更已验收。

## 供应方授权签发器

独立 Windows 签发器已接入工程，运行 `./tools/run.ps1 dev:issuer`。支持客户申请、口令保护密钥、限期／永久授权、序号台账、续期扩容和加密备份恢复。使用与信任配置见 [供应方操作手册](docs/provider-issuer.md)。供应方包通过 `package:issuer` 生成；客户 `package:win` 明确使用测试公钥，正式信任构建使用 `package:win:production` 并设置 `METAEXAM_TRUST_MANIFEST`，不回退测试配置。客户包不包含签发器或私钥。

GitHub 自动代码质量与安全扫描见 [代码质量检查](docs/code-quality.md)。
