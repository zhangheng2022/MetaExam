# MetaExam 开发指引

## 开始任务

1. 从[文档导航](docs/README.md)找到当前操作手册，再按下表阅读本次改动涉及的模块。数据库当前为 **V13**。历史文档中的版本、路径和验收结论仅适用于其记录的批次。
2. 定位代码时遵循上级 AGENTS.md。存在 `graphify-out/graph.json` 时先运行 `graphify query "<问题>"`，查调用关系用 `graphify path`，查具体概念用 `graphify explain`。修改代码后在仓库根目录运行 `graphify update .`。
3. 用 `package.json`、`pnpm-lock.yaml` 和 `toolchain.lock.json` 确认依赖及版本。按需使用[官方工具与技能](docs/ai-development.md)，限官方发布或官方文档推荐的工具。不得自动全局安装、升级技术栈或连接云服务。
4. 在仓库根目录用 `./tools/run.ps1 <命令>` 调用项目锁定的 Node.js 和 pnpm，保持系统 PATH 原样。`dev` 启动 API、Worker、Web 和管理器，`dev:web` 启动前三者，`dev:issuer` 启动供应方签发器。复用现有启动器，开发机只运行普通进程。详见[命令手册](docs/commands.md)。

## 按改动选择手册和测试

修改模块前先读同一行的手册，确认权限、状态转换和失败处理。专项名称通过 `./tools/run.ps1 test <名称>` 执行，完整列表用 `./tools/run.ps1 test --list` 查看。跨模块改动合并各行的验证范围。

| 改动范围                     | 必读手册                                                                                                                                                                                                            | 专项名称                                                                                  |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| 初始化、账号、组织、批量账号 | [初始化与登录](docs/m1-acceptance.md)、[组织管理](docs/m1-management.md)、[试点](docs/pilot-plan.md)                                                                                                                | `m1`、`management`、`pilot`                                                               |
| 编辑、回收站、删除、归档     | [记录生命周期](docs/management-lifecycle.md)                                                                                                                                                                        | `lifecycle`                                                                               |
| 题库、Excel、图片            | [题库](docs/m2-questions.md)、[导入](docs/m2-imports.md)                                                                                                                                                            | `questions`、`imports`                                                                    |
| 组卷、发布、入场、答题       | [试卷](docs/m2-papers.md)、[发布与名单](docs/m2-exams.md)、[答题](docs/m2-attempts.md)                                                                                                                              | `papers`、`exams`、`attempts`                                                             |
| 阅卷、成绩、统计导出         | [阅卷](docs/m2-grading.md)、[统计与导出](docs/m2-reports.md)                                                                                                                                                        | `grading`、`reports`                                                                      |
| 管理器、服务、诊断           | [管理器](docs/local-manager.md)、[服务控制](docs/manager-services-024.md)、[升级时退出](docs/manager-auto-exit.md)、[诊断](docs/m3-diagnostics.md)                                                                  | `desktop`、`manager-services`、`manager-exit`、`diagnostics`                              |
| 客户授权、供应方签发         | [授权维护](docs/m3-license-manager.md)、[签发器](docs/provider-issuer.md)                                                                                                                                           | `license-manager`、`issuer`                                                               |
| 备份恢复、升级、修复         | [备份恢复](docs/m3-backup.md)、[离线升级](docs/m3-upgrade.md)、[安装修复](docs/install-repair.md)                                                                                                                   | `backup`、`upgrade`、`install-repair`                                                     |
| 安装、数据目录、网络         | [安装维护](docs/installation.md)、[活动安装识别](docs/active-installation-040.md)、[Windows 兼容](docs/windows-compatibility.md)、[安装后置步骤](docs/server2025-installation-fix.md)、[HTTP](docs/http-network.md) | `compatibility`、`prerequisites`、`installer-result`、`installer-startup`、`http-network` |

## 工程边界

- `apps/web` 使用 React/Vite，`apps/api` 使用 NestJS/Fastify，`apps/worker` 是独立进程。客户管理器和供应方签发器分别在 `apps/desktop` 和 `apps/issuer`。开发 NestJS 功能前读取对应官方技能，按锁文件确认可用包。保留 Fastify adapter、服务端 Zod 校验和现有构建链。使用生成器先执行 `nest generate ... --dry-run`，禁止执行 `nest new` 或将 Worker 改为 Nest 应用。
- 共享类型与校验放在 `packages/contracts`，纯授权规则放在 `packages/domain`，持久化放在 `packages/db`，共享组件放在 `packages/ui`。contracts 向浏览器导出 ESM 源码，向 Node 导出 dist/CommonJS。浏览器禁止导入数据库和 Node 私有实现。
- 保持 TypeScript strict、项目引用、ESLint flat config、React Hooks 规则和 Prettier。官方技能文件保留上游格式。

## UI 设计规范

开发 Web 或 Electron 界面前，阅读 [Ant Design 视觉语言](https://ant.design/design.md)、[项目设计规范](DESIGN.md)和[本地 Ant Design 技能](.agents/skills/antd/SKILL.md)。组件 API 用锁定版本的本地 CLI 查询，例如 `./tools/run.ps1 exec antd doc Form --version 6.7.2 --lang zh`。

复用共享 UI 和 Ant Design 原生组件。沿用默认蓝色、4px 间距体系和 14px 正文，通过 `ConfigProvider`、组件 Token 或 `theme.useToken` 调整样式。实现加载、空数据、失败、无权限和窄屏状态，操作入口须能完成对应动作。界面约定有变时同步更新 DESIGN.md。

## 数据与考试业务

- **迁移与事务。** 在 `packages/db/src/migrations.ts` 追加显式迁移并设计旧库升级路径。`schema.ts` 描述当前结构，`index.ts` 管理逐版事务和咨询锁。禁止改写已执行迁移或使用 schema push。业务连接统一走 `createDatabase` 并遵守维护锁与标记。专用维护连接按对应手册创建。SQL 使用参数绑定，同一事务复用一个 `PoolClient` 并在结束时释放。队列须支持租约、幂等和重启恢复。
- **写入与审计。** 从认证身份确定数据范围，在事务内重新鉴权并复用业务锁、revision 和审计。客户端提交的账号 ID 不能作为授权依据。批量操作有一项失败就整批回滚。审计禁止记录密码、令牌、题目正文和答案。
- **初始化与账号。** 使用官方 NestJS 认证／授权包和 PostgreSQL Cookie 会话，禁止 JWT 或内存会话回退。初始化须同时满足回环请求和一次性令牌校验，令牌仅由提升权限的主进程或 CLI 读取。初始化完成后只能走账号重置流程恢复密码。管理端创建或重置账号后强制改密，`mustChangePassword` 期间只允许查询本人身份、改密和退出。改密递增凭据版本，创建会话时复核版本。改密、重置和停用均撤销会话。账号只可停用，保护最后一名管理员，禁止通用默认密码。
- **题库与导入。** 公共题库仅管理员可写，教师按有效授课范围读取公共题库、维护本人资源。Excel 上限为 500 题、2 MiB。导入须先预检、再显式确认，执行时复核权限、有效期、租约和重复题，保留旧题。文件经鉴权接口读取。图片只接受经解码并重新编码的 PNG/JPEG。
- **版本与删除。** 保存题目时新增不可变版本，试卷固定引用该版本。修改冻结试卷须复制为草稿。保留历史版本和仍被引用的图片。题库、题目删除后进回收站。试卷和考试仅草稿可永久删除，冻结试卷及已结束或取消的考试使用独立归档状态。课程、班级仅无引用时可删。归档后考生仍可查看历史考试与成绩。
- **答题与成绩。** 已发布试卷、名单、答卷和成绩按阶段保护，源数据变动不得改写快照。每人每场只能入场一次，同时只能参加一场。保存用 `revision` 和 `mutationId` 处理并发与重试，交卷后锁定答卷。阅卷须幂等，成绩发布不可撤回，缺考单独记录。学生接口显式选取返回字段，排除标准答案、解析、他人数据和内部评分身份。

### 客户软件授权

当前源码通过 `SOFTWARE_LICENSE_REQUIRED` 统一暂停发布和入场的授权门禁，禁止用环境变量、请求或用户设置覆盖。发布和新入场跳过授权验签、硬件采集及授权人数校验。账号权限、考试时间、名单和答卷保护仍生效。详见[当前授权规则](docs/m3-license-manager.md)。

授权文件维护链路保留本地 Ed25519 验签，无授权服务器、公钥下载或在线时间依赖。每次操作重新判定授权，初始化、登录和维护独立于激活状态。将来恢复门禁时，先在事务外异步采集设备信息，再在发布或入场事务内加锁复核授权、实例及容量。发布不占名额，入场校验后原子分配。关闭页面不释放名额，已合法入场者可在授权到期后继续作答。

## Windows 安装与维护

- **安装目标。** 客户包和供应方包支持 Windows 10 1507～22H2 x64（含对应 LTSB/LTSC）、Windows 11 x64、Server 2022/2025 x64 桌面体验。复用现有兼容检查，排除 x86、ARM64、Server Core 和更早的服务器版本。客户包离线补装缺少的 .NET 4.6.2／VC++ x64，需重启时停止安装。路径须能由系统代码页表示，`InitializeWizard` 不提前展开 `{app}`。
- **新装与重装。** 在所选安装目录创建新的 `data`。卸载保留原数据，重装不扫描、读取、迁移、删除或接管旧数据。仅有程序文件的目录可覆盖。缺少安装记录但目录内有业务数据时，先验证归属，再按冷备份修复流程处理。
- **升级与修复。** 正常升级和 `configuring` 修复保留原数据位置。外部分离数据只从归属当前程序目录的已注册服务配置发现，管理器读取维护流程写入的 v2 活动绑定。禁止对已有数据库执行 initdb 或对已初始化业务重开令牌。失败时保留数据、旧程序、备份和维护标记，仅允许相同 buildId 续跑。禁止删除标记、强杀进程、重新初始化或降级绕过故障。保留子进程非零退出码，健康检查通过后才标记 `installed` 并解除门禁。
- **备份与恢复。** 备份数据库和历史附件，限同机、同实例、当前版本。停 API 和 Worker，保持 PostgreSQL 运行，禁止自动强停考试。恢复须验证 HMAC、设备、版本、摘要及临时库，保留授权和信任，使旧会话失效。序号及可信时间只可提高。清理须精确定位库和文件，禁止按前缀批量清理。

### 管理器、网络与签发器

- 客户管理器默认请求管理员权限，启用 sandbox、contextIsolation 和受限 preload/IPC。主进程校验请求来源与权限，负责文件选择。IPC 禁止接收任意路径、URL、服务名或命令。维护 CLI 读取配置前先鉴权，操作数据库时使用运行数据库身份。
- 关闭窗口时进入托盘，后台服务继续运行。重复启动恢复窗口。维护期间禁止退出，原生对话框打开期间禁止隐藏，不添加登录自启动。升级时在安装锁内通过 Restart Manager 非强制关闭本安装的管理器，正在维护或显示原生对话框时须拒绝关闭。
- 连接凭据按需读取。密码默认隐藏，显示满 60 秒、面板折叠或窗口隐藏即清除。由主进程复制并有条件地清理剪贴板。日志、诊断和持久化状态禁止保存明文凭据。诊断只输出固定脱敏字段，无法判断时保留未知状态。
- HTTP 监听 `0.0.0.0`，数据库和管理器探针使用回环地址。保留 production 配置、CSRF 防护，以及带 HttpOnly 和 SameSite=Lax 的 `metaexam_http_session` Cookie。浏览器用 `getRandomValues` 生成 UUID，测试覆盖非安全上下文的 HTTP。保持现行 HTTP 部署方式，不恢复 HTTPS 或域名配置。
- 供应方签发器使用独立 SQLite 台账，禁止连接客户数据库。私钥仅在子进程内解密，口令不得进入命令行、环境、日志或持久化设置。先保存已签授权字节，再导出，重复导出复用原字节。实例序号不得降低。客户包排除签发器，供应方包排除真实密钥和台账。

## 验证与交付

**源码或配置变更**必须运行以下三项检查和本次改动对应的专项测试。测试须验证真实行为，禁止跳过失败、排除源码或添加生产权限绕过开关。

```powershell
./tools/run.ps1 typecheck
./tools/run.ps1 lint --max-warnings 0
./tools/run.ps1 format:check
```

| 涉及的改动                    | 追加验证                                                                                                                                                                        |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web 或 Electron 界面          | `test ui`。组件交互可用 `test component` 定位。                                                                                                                                 |
| 数据库、API 或 Worker         | `test integration`。使用 `tests/support/database-fixture.mts` 建隔离库和合成数据，保留开发账号。                                                                                |
| 管理器                        | `test desktop`。真实 UAC、ACL、DPI、Windows 服务、重启及整场考试容量须在对应环境验收。                                                                                          |
| 共享包入口或前端运行时 schema | `test web-dev` 验证 Vite 冷缓存、登录及懒加载表单。即使生产构建成功也须运行。                                                                                                   |
| 打包链路                      | `package:win`、`test package`。升级用 `METAEXAM_UPGRADE_BASELINE` 指向真实旧载荷。保留旧包与基线，交付内容变化时提升补丁版本，禁止伪造版本、覆盖同版本 EXE／SHA256 或补签旧包。 |

- **测试与 CI。** `test dev` 会临时修改源码，须独占运行。新增套件在 `tests/suites.json` 定义步骤，并在 `tools/ci/profiles.json` 归组或注明手动验收理由。执行 `test ci` 核对覆盖。master 推送执行快速质量检查，PR 追加 CodeQL，手动 full 执行五组回归，每周扫描并维护工具缓存。详见[测试架构](docs/testing.md)和[质量检查](docs/code-quality.md)。
- **签名与发布。** 按[签名规范](docs/code-signing.md)自签名，失败即中止。禁止回退到无签名包、自动创建证书或导入信任根。Authenticode 证书与授权 Ed25519 密钥分开。正式客户包的信任清单须匹配版本、环境和公钥指纹，禁止回退测试配置或覆盖旧安装信任。云端签名 Secrets 仅用于 master 手动工作流。手动发布要求本次运行的同一 SHA 通过质量检查、全部回归和两种 CodeQL 扫描。上传中断时在原运行重试失败作业，复用已封存的安装资产，禁止覆盖发布资产。详见[发布手册](docs/github-release.md)。
- **代码提交。** 开发和相关验证完成后检查差异，仅暂存本任务内容，**直接创建中文本地提交**。排除 `.local`、`artifacts`、私钥、日志、会话和运行数据。私密证书备份位于 `C:\Users\96227\OneDrive\MetaExam\code-signing`。交付时报告提交号、验证结果及待验收项。推送或发布须取得用户对本次任务的明确授权。

<!-- prettier-ignore-start -->

<!-- antd-cli setup start -->
## Ant Design CLI Skill

Use the shared Ant Design skill at `.agents/skills/antd/SKILL.md` before working on Ant Design code in this repository.

The skill teaches agents when and how to call `@ant-design/cli` commands such as `antd info`, `antd doc`, `antd demo`, `antd token`, `antd semantic`, and `antd changelog`.

<!-- antd-cli setup end -->

<!-- prettier-ignore-end -->
