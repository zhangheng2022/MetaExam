# MetaExam AI 开发指引

## 项目与入口

pnpm workspace：React/Vite Web、NestJS/Fastify API、独立 Worker、Electron 管理器与供应方签发器。共享类型／校验放 `packages/contracts`，纯授权规则放 `domain`，持久化放 `db`，界面放 `ui`；浏览器不得导入数据库或 Node.js 私有实现。

- 从 [文档导航](docs/README.md) 查当前规则，历史版本和验收结论只适用于记录的批次。当前数据库为 **V12**。
- 所有项目命令使用 `./tools/run.ps1 <命令>`，锁定 Node.js 与 pnpm，不修改系统 PATH。命令见 [commands](docs/commands.md)，专项测试用 `test <名称>`，新增套件放 `tests/suites.json`。
- `dev` 启动后台、Web 与管理器，`dev:web` 不启动管理器；关闭 Electron 不停止后台，不另造启动器。开发机只运行普通进程，实际 Windows 服务及重启在独立环境验收。
- 代码问题先按上级 AGENTS.md 查询 Graphify；代码变更后运行 `graphify update .`。

## 工具与界面

- 先核对 `package.json`、`pnpm-lock.yaml`、`toolchain.lock.json`，再查 [官方资料](docs/ai-development.md)。仅使用官方发布或官方文档推荐的技能／工具，按需读取技能，不自动全局安装、升级技术栈或连接云服务。
- NestJS 任务使用相关官方技能；可选包不代表项目已安装。保持 Fastify adapter、服务端 Zod 校验及既有构建链；代码生成先 `nest generate ... --dry-run`，不执行 `nest new`，不把 Worker 改为 Nest 应用。
- Web／Electron 界面开发前阅读 [Ant Design 视觉语言](https://ant.design/design.md) 和 [DESIGN.md](DESIGN.md)。组件 API 通过 `./tools/run.ps1 exec` 调用本地 Ant Design CLI，指定 `--version 6.7.2`。
- 复用 `packages/ui`，保持默认蓝色、原生组件和 Design Token；使用 ConfigProvider／组件 Token／theme.useToken，避免零散硬编码覆盖。采用 4px 间距、14px 正文，补齐加载、空数据、失败、无权限和窄屏状态，不放虚假操作入口。界面约定改变时更新 DESIGN.md。
- 保持 TypeScript strict、项目引用、ESLint flat config、React Hooks 规则与 Prettier。官方技能目录保持上游格式，不批量格式化。

## 数据与权限底线

- 显式迁移注册在 `packages/db/src/migrations.ts`，逐版事务及咨询锁由 `index.ts` 管理，`schema.ts` 声明当前结构。已执行迁移不可改写，禁止用 schema push 替代迁移；新增迁移须设计升级路径。
- SQL 参数化；事务使用同一 PoolClient 并释放连接。保留队列租约、幂等和重启恢复。业务连接走 `createDatabase`，不得绕过维护锁与标记；专用维护连接按对应文档执行。
- 写操作在事务中重新鉴权，复用统一业务锁、revision 和审计；数据范围来自认证身份，不信任客户端账号 ID。批量操作整批回滚，审计不复制密码、令牌、题目正文或答案。
- 认证使用官方 NestJS 认证／授权包及 PostgreSQL Cookie 会话，不引入 JWT 或内存会话回退。初始化仅限回环请求和一次性令牌，由提升权限主进程／CLI 读取；完成后不得重开初始化恢复密码。
- 管理创建／重置账号强制改密；mustChangePassword 时仅允许本人身份、改密和退出。改密更新凭据版本，创建会话复核版本；改密、重置和停用撤销会话。账号仅停用、不删除，无通用默认密码，保护最后管理员。
- 公共题库仅管理员可写；教师按有效授课范围读取公共题库、维护本人资源。学生接口显式挑选字段，不返回标准答案、解析、他人数据或内部评分身份。
- 题目保存新增不可变版本；试卷固定引用版本，冻结后通过复制草稿修改。发布后的试卷、名单、答卷及成绩按各阶段规则保护，不随源数据改变。历史版本和仍被引用的图片不得删除。
- 题库／题目删除进回收站；试卷／考试仅草稿可永久删除，冻结试卷及结束／取消考试用独立归档状态。课程／班级仅无引用时可删。归档不能隐藏考生历史考试或成绩。
- 导入先预检再显式确认，执行时复核权限、有效期、租约及重复题，不覆盖旧题。题库 Excel 最多 500 题、2 MiB；文件经权限接口读取，不静态暴露。图片仅接受解码重编码后的 PNG/JPEG。
- 当前客户授权门禁已暂停，发布和入场统一按源码 SOFTWARE_LICENSE_REQUIRED 策略开放，不接受运行时开关；详情见 docs/m3-license-manager.md。账号权限、考试时间与名单、答卷保护继续生效。以下验签要求适用于保留的授权文件维护链路及未来恢复门禁时。
- 软件授权与登录分离，未激活不阻止初始化、登录或维护。Ed25519 完全本地验签，无授权服务器、公钥下载或在线时间依赖；不得缓存授权判定。设备采集异步且在事务前完成，发布／入场事务中仍锁定并重验授权、实例及容量，不持锁等待硬件。
- 发布不分配答题名额；入场单独校验并原子分配，一人一场一次且同时一场。已合法入场不因授权到期中断；关闭页面不释放容量。保存使用 revision／mutationId，交卷后不可改答卷。阅卷幂等，成绩发布不可撤回，缺考不等于零分。

## 安装与本地维护

- 当前安装规则以 [installation](docs/installation.md) 和 [活动安装识别](docs/active-installation-040.md) 为准。新装／卸载后重装使用新目录的 `app/data`，旧数据不读取、迁移、删除或接管；仅有程序文件的目录允许覆盖。缺记录但有本地数据时验证归属后冷备份修复，不扫描历史位置。
- 正常升级与 configuring 修复保留原数据位置；外部分离数据仅从归属当前程序目录的已注册服务配置发现，管理器使用维护流程写入的 v2 活动绑定。已有数据库不得 initdb，已初始化业务不得重开令牌。
- 两种包目标为 Windows 10 1507～22H2 x64（含对应 LTSB/LTSC）、Windows 11 x64、Server 2022/2025 x64 桌面体验；不支持 x86、ARM64、Server Core 或更早服务器。复用现有兼容检查；客户包离线补装缺少的 .NET 4.6.2／VC++ x64，需重启则停止安装。路径须能由系统代码页表示，`InitializeWizard` 不提前展开 `{app}`。
- 升级／修复失败保留数据、旧程序、备份和维护标记，仅同 buildId 续跑；不删标记、强杀进程、重新初始化或降级绕过。健康检查通过后才标记 installed／解除门禁，保留子进程非零失败退出码。
- 备份含数据库和历史附件，仅同机、同实例、当前版本；停止 API/Worker，保持 PostgreSQL 运行，不自动强停考试。恢复验证 HMAC、设备、版本、摘要和临时库；保留授权／信任，序号及可信时间只能提高，旧会话失效。不按前缀批量清理库或文件。
- 客户管理器默认请求管理员权限；保持 sandbox、contextIsolation、受限 preload/IPC。主进程检查来源、权限并处理文件选择，IPC 不接收任意路径、URL、服务名或命令，维护 CLI 在读配置前鉴权并使用运行数据库身份。
- 关闭管理器到托盘、不停服务；维护期间禁止退出，原生对话框期间不能隐藏，重复启动恢复窗口，不加登录自启动。升级通过 Restart Manager 在安装锁内非强制关闭本安装管理器，维护／对话框期间须拒绝。
- 连接凭据按需读取；密码默认隐藏、60 秒或折叠／隐藏时清除，复制由主进程执行并条件清理剪贴板。日志、诊断和持久化状态不得含明文。诊断只选固定脱敏字段，未知不得当作未激活／未初始化。
- HTTP 统一监听 `0.0.0.0`，数据库和管理器探针走回环；保持 production、CSRF、HttpOnly／SameSite=Lax 的 `metaexam_http_session` Cookie。浏览器 UUID 使用 getRandomValues，测试覆盖非安全 HTTP，不恢复 HTTPS／域名配置。
- 签发器独立 SQLite 台账，不连接客户数据库；私钥仅子进程内解密，口令不进命令行、环境、日志或持久化设置。先保存授权字节再导出，重导出不重签，实例序号不可降低。客户包不带签发器，供应方包不带真实密钥或台账。

## 按任务阅读与测试

修改对应模块前阅读以下文档，遵循其中详细权限、状态机和失败处理规则；下表测试名称均通过 `./tools/run.ps1 test <名称>` 执行。

| 范围                 | 文档                                                                                                                                             | 专项测试                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| 身份、组织、批量账号 | [账号与组织](docs/m1-management.md)、[试点](docs/pilot-plan.md)                                                                                  | m1、management、pilot                                                           |
| 编辑、删除、归档     | [记录生命周期](docs/management-lifecycle.md)                                                                                                     | lifecycle                                                                       |
| 题库、Excel、图片    | [题库](docs/m2-questions.md)、[导入](docs/m2-imports.md)                                                                                         | questions、imports                                                              |
| 组卷、考试、答题     | [试卷](docs/m2-papers.md)、[发布](docs/m2-exams.md)、[答题](docs/m2-attempts.md)                                                                 | papers、exams、attempts                                                         |
| 阅卷、成绩导出       | [阅卷](docs/m2-grading.md)、[统计](docs/m2-reports.md)                                                                                           | grading、reports                                                                |
| 管理器、服务、诊断   | [管理器](docs/local-manager.md)、[服务控制](docs/manager-services-024.md)、[自动退出](docs/manager-auto-exit.md)、[诊断](docs/m3-diagnostics.md) | desktop、manager-services、manager-exit、diagnostics                            |
| 客户授权、签发器     | [授权维护](docs/m3-license-manager.md)、[签发器](docs/provider-issuer.md)                                                                        | license-manager、issuer                                                         |
| 备份、升级、修复     | [备份](docs/m3-backup.md)、[升级](docs/m3-upgrade.md)、[修复](docs/install-repair.md)                                                            | backup、upgrade、install-repair                                                 |
| 安装、网络           | [兼容](docs/windows-compatibility.md)、[HTTP](docs/http-network.md)、[后置步骤](docs/server2025-installation-fix.md)                             | compatibility、prerequisites、installer-result、installer-startup、http-network |

## 验证与交付

- 源码／配置改动运行 `typecheck`、`lint --max-warnings 0`、`format:check` 和相关专项；UI 加 `test ui`，数据库/API/Worker 加 `test integration`，管理器加 `test desktop`。测试验证真实行为，不跳过失败或排除源码来隐藏告警；CI 规则见 [code-quality](docs/code-quality.md)。
- CI 分组登记在 `tools/ci/profiles.json`，引用 `tests/suites.json` 的现有套件；新增套件必须归组或写明手动理由，`test ci` 校验完整覆盖。项目检查在 master 推送时执行快速质量检查，PR 追加 CodeQL，手动 full 执行五组回归，每周扫描并维护工具缓存。发布仅 master 手动，默认 `validate`，候选须通过本次运行同 SHA 的质量、全部回归及两种 CodeQL 扫描；`resume` 只使用原安装资产，不重建或重签。详见 [github-release](docs/github-release.md)。
- 共享包入口／前端运行时 schema 变更加 `test web-dev`，验证 Vite 冷缓存、登录和懒加载表单；生产构建不能替代。保持 contracts 的浏览器 ESM 源码入口与 Node dist/CommonJS 入口。
- 测试使用 `tests/support/database-fixture.mts` 隔离库和合成数据，不清空开发账号。`test dev` 临时修改源码，必须独占。模拟权限、缩放及短时负载不代表真实 UAC、ACL、DPI、服务、重启或整场容量验收；不加生产权限绕过开关。
- 打包链路改动执行 `package:win`、`test package`；升级用 `METAEXAM_UPGRADE_BASELINE` 指向真实旧载荷。保留旧包／基线，不伪造版本、覆盖同版本 EXE／SHA256 或补签旧包；交付内容变更提升补丁版本。
- 按 [签名规范](docs/code-signing.md) 自签名，失败中止，不回退无签名、不自动创建证书或导入信任根。Authenticode 与授权 Ed25519 密钥分离；正式客户包必须有匹配版本、环境及公钥指纹的信任清单，不回退测试配置、不覆盖旧安装信任。
- `.local`、artifacts、私钥、日志、会话和运行数据不提交；私密证书备份在 `C:\Users\96227\OneDrive\MetaExam\code-signing`。云端签名 Secrets 仅用于 master 手动工作流，发布资产不可覆盖，流程见 [github-release](docs/github-release.md)。
- 完成开发及相关验证后检查差异，**直接创建中文本地提交**，只纳入本任务内容；报告提交号、验证和待验收项。推送／发布须有用户针对当前任务的明确指令，历史授权不延续。

<!-- prettier-ignore-start -->

<!-- antd-cli setup start -->
## Ant Design CLI Skill

Use the shared Ant Design skill at `.agents/skills/antd/SKILL.md` before working on Ant Design code in this repository.

The skill teaches agents when and how to call `@ant-design/cli` commands such as `antd info`, `antd doc`, `antd demo`, `antd token`, `antd semantic`, and `antd changelog`.

<!-- antd-cli setup end -->

<!-- prettier-ignore-end -->
