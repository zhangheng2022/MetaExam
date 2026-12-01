# MetaExam AI 开发指引

## 项目上下文

这是 pnpm workspace：React/Vite Web、NestJS/Fastify API、独立 Worker、Electron 管理端及供应方签发器；共享 contracts、domain、db、ui。界面使用 Ant Design 默认蓝色主题。开发机只运行普通进程；Windows 服务安装及重启验收在独立环境进行。当前文档入口见 docs/README.md；M0 历史状态见 docs/phase1-status.md。

## 官方资料和技能

- 先按 package.json、pnpm-lock.yaml、toolchain.lock.json 确认版本，再查 [官方文档索引](docs/ai-development.md)。官方文档中的最新版本示例不等于本项目已安装的 API。
- `.agents/skills` 只放官方包提供的原版技能；按任务读取相关 SKILL.md，不一次加载全部。来源及恢复命令见文档索引。
- NestJS 任务使用 nestjs 系列官方技能。它们介绍的认证、ORM 集成、Observe 等可选包，并非本项目已安装组件；添加依赖要服务于用户当前需求。
- Ant Design 任务先用本地 CLI 查目标版本的属性、示例和 token。组件与主题复用 packages/ui。
- 技能示例中的全局安装、自动升级或云服务连接不是本项目默认操作；这里通过 tools/run.ps1 exec 使用锁定的本地 CLI。Ant Design 查询指定 --version 6.7.2；升级依赖仍按当前任务范围处理。
- 浏览器检查可用 Playwright 官方技能及项目现有测试。新增测试应验证用户可见行为，不能通过跳过失败测试来宣称功能通过。
- 用户要求只安装官方发布或官方文档明确推荐的技能和工具；不要用同名社区技能替代，不自动升级整个技术栈。

## UI 设计规范

- 所有 Web 与 Electron 界面开发、生成和优化，必须先阅读并遵循 [Ant Design 官方视觉语言](https://ant.design/design.md)，结合 DESIGN.md 中当前页面约定实现。
- 保持 Ant Design 默认蓝色主题，优先使用原生组件、默认算法和 Design Token；通过 ConfigProvider、组件 Token 或 theme.useToken 统一定制，不用零散硬编码样式覆盖组件视觉语言。
- 布局采用 4px 间距体系，正文以 14px 为基准；统一字体层级、表单密度、导航和反馈状态。补全加载、空数据、失败、无权限及移动端状态，不展示虚构数据或未实现的操作入口。
- design.md 用于视觉和交互指导；组件 API 必须通过锁定版本的本地 CLI 核对。用户明确的设计要求优先，不因官方文档更新自动升级依赖；界面约定发生变化时同步更新 DESIGN.md。

## 开发入口

在仓库根目录使用 `./tools/run.ps1 <命令>`，它使用项目 Node.js 24 和锁定 pnpm；不修改系统 PATH。常用命令：dev、build、typecheck、lint、format:check、test。

- `dev` 启动 TypeScript 项目引用监听、API/Worker 自动重启、Vite 热更新及 Electron 窗口；`dev:web` 只启动后台和 Web。关闭 Electron 不停止后台；不要另造启动器。
- Nest CLI 只辅助 API 代码生成；先 `nest generate ... --dry-run` 查看路径。不要在现有仓库执行 nest new，不把 Worker 改造成 Nest 应用，不覆盖统一构建链路。
- 共享类型/校验放 contracts；纯授权规则放 domain；持久化放 db；界面放 ui。浏览器代码不能导入数据库或 Node.js 私有实现。
- contracts 的 `browser` 导出指向 ESM TypeScript 源码，Node 默认入口仍为 dist/CommonJS。修改共享包入口或前端运行时 schema 引用后执行 `test web-dev`，验证真实 Vite 冷缓存登录、懒加载业务页和表单；生产构建测试不能替代开发模式验证。
- 使用项目 ESLint flat config、React Hooks recommended 规则与 Prettier。TypeScript 保持 strict 和既有项目引用。

## 业务与运行约束

- 全新安装及卸载后重装固定使用新安装目录的 app/data。旧数据不读取、不迁移、不删除、不兼容；已卸载数据不接管；仅有程序文件的非空目录允许覆盖，缺失记录且存在本地数据时先验证并恢复记录、走冷备份修复，不扫描 ProgramData、注册表旧位置或 installation-location.json。正常升级及 configuring 修复保留原数据位置；外部分离数据只能由归属当前程序目录的已注册服务配置发现，不能扫描历史位置或接管已卸载数据。管理器使用维护流程写入的 v2 活动绑定，忽略 v1 重装提示。0.1.40 规则见 docs/active-installation-040.md。中文路径 initdb 使用受限 ASCII 临时 share 输入，路径仍须能由系统代码页表示。

- 两种安装包的系统目标统一为 Windows 10 1507～22H2 全部正式版本 x64（包括对应 LTSB/LTSC）、Windows 11 x64、Windows Server 2022/2025 x64（桌面体验），详见 docs/windows-compatibility.md。不支持 Server Core、ARM64、x86 或更早服务器；复用 installer/inno/windows-compatibility.iss，不加入生产测试绕过参数。客户包在复制业务文件前离线补装缺少的 .NET 4.6.2 与 VC++ x64 运行库，版本足够则跳过，依赖重启先停止本次安装。改动运行 test compatibility、test prerequisites，目标系统真实安装、依赖补装、ACL、服务与重启仍需独立验收；目标不等于已验证或上游支持承诺。

- Nest 使用 Fastify adapter；不要直接套用 Express 请求类型、中间件或测试启动方式。外部输入须在服务端验证；当前协议使用 Zod。
- 数据库迁移由 packages/db/src/migrations.ts 中的 V1～V11 注册表及 index.ts 中的逐版事务/连接咨询锁管理。schema.ts 声明现有表；仍禁止用 push 代替显式迁移。已执行迁移不可原地改写；新迁移需单独设计升级路径。
- pg 事务必须使用同一 PoolClient 并释放连接；查询参数化。任务租约领取、幂等和重启恢复语义须保留。
- 授权使用 Node crypto Ed25519 完全本地验签；不加入授权服务器、公钥下载或在线时间依赖。签发工具与私钥不进入客户包。
- Windows 指纹采集使用异步子进程，仅合并正在进行的采集；不得缓存授权判定。发布／入场在开启业务事务前采集设备信息，事务内仍锁定并重新验签最新授权、核对安装实例和容量，禁止持锁等待硬件采集。
- Electron 保持 sandbox、contextIsolation、受限 preload/IPC；窗口退出不停止 API/Worker。客户 0.1.17 管理器关闭到托盘，只有托盘“退出管理器”真正退出；维护执行中禁止主动退出、原生文件对话框期间不能隐藏，同用户重复启动恢复窗口；不增加登录自启动，详见 docs/local-manager.md。动态 CSS 的既有 CSP 例外不能扩展成任意脚本执行。
- 0.1.27 起升级／修复可通过 Windows Restart Manager 非强制请求退出本安装的管理器，先持有安装操作锁；新版窗口维护／对话框期间拒绝 close-app 请求。日常窗口关闭仍到托盘，不影响服务。使用 test manager-exit 验证，见 docs/manager-auto-exit.md。
- 程序文件与数据目录保持隔离（允许固定 app/data），已有数据库不能重新初始化。安装包使用自签名 Authenticode，签名规则见 docs/code-signing.md。2026-11-25 的用户验收仅覆盖 M0／M1 第一批，后续安装改动按影响范围执行独立环境回归。

## 验证

- GitHub 质量检查见 docs/code-quality.md：基础检查保留独立步骤，CI ESLint 要求零警告；CodeQL 扫描 JavaScript/TypeScript 与 Actions。扫描任务不读取签名 Secrets，不通过排除源码或忽略失败来隐藏告警。

- 按改动选择已有检查；源码/配置修改运行 typecheck、lint、format:check 和相关测试。
- 客户安装后置步骤的结果必须保留非零失败退出码，使用 `test installer-result` 执行实际共用 Inno 逻辑。打包回归须覆盖未内联的数据库服务依赖；首次令牌文件锁不能与离线维护锁复用。Server 2025 故障与验收范围见 `docs/server2025-installation-fix.md`。
- 安装向导启动及路径检查改动运行 `test installer-startup`；`InitializeWizard` 阶段不能提前展开 `{app}`，须保持复制文件前的路径编码检查。
- UI 改动运行 test ui；数据库/API/Worker 改动运行 test integration；打包链路改动运行 package:win 和 test package。
- 本地管理器改动另运行 test desktop，覆盖真实 Electron 普通权限拒绝、状态切换、受限 IPC 和窗口布局。模拟初始化成功与内容缩放不能代替独立环境的提升权限 ACL、实际 Windows DPI 验收；实现记录见 docs/local-manager.md。
- test dev 临时改写源码验证热更新，需独占执行，不与编辑、构建或其他测试并行。
- `.local`、私钥、日志、浏览器会话和 artifacts 不提交；官方技能目录保留上游格式，不对其批量格式化。
- 代码问题先遵循上级 AGENTS.md 使用 graphify 查询；代码变更后运行 `graphify update .`。

## 身份与初始化

- 业务认证使用官方 @nestjs/authentication 和 @nestjs/authorization；Cookie 会话存 PostgreSQL，令牌原文不进数据库、日志或 localStorage。不要引入 JWT 或内存会话回退。
- 初始化只允许回环请求 + 一次性令牌；仅提升权限 Electron 主进程/维护 CLI 读取令牌，不开放浏览器初始化表单。完成后不得重开初始化作为密码恢复。
- 身份与软件授权分离；未激活不阻止初始化/登录/维护。改密更新凭据版本并撤销所有会话，创建会话必须复核版本。
- 管理创建/重置账号必须强制改密；仅允许查看本人身份、改密和退出，业务权限策略须检查 mustChangePassword。重置与停用撤销会话；不提供删除账号或默认通用密码。
- 管理写操作在数据库事务内重新校验管理员权限，并使用统一咨询锁保护最后管理员、角色与组织关系；新增管理写入口须复用此约束。教师/学生数据范围从认证身份计算，不信任客户端传入的账号 ID。编辑使用 revision 防止覆盖，审计不记录密码或令牌。
- M1 第二批实现与验收见 docs/m1-management.md；test management 使用独立数据库验证接口与真实浏览器流程，新包独立环境回归单独记录。
- 身份数据库测试使用 tests/database-fixture.mts 的独立测试库；不能清空开发账号。test m1 覆盖迁移、初始化、会话、权限、队列和浏览器；普通权限 Electron 测试不代表提升权限 ACL 验收。
- M1 安装维护与独立环境回归清单见 docs/m1-acceptance.md；2026-11-25 用户确认独立环境验收完成，M0 完成、M1 第一批验收完成，不代表后续 M1 批次完成。确认记录见 docs/m1-status.md。

## 管理编辑与删除

- 当前数据库为 V11，见 docs/management-lifecycle.md。题库／题目删除进入回收站，历史版本及图片引用保留；冻结试卷和结束／取消考试使用独立归档状态。仅草稿可永久删除，课程／班级只能在无引用时删除。V1～V10 不改写，早期批次的“保持 V10”描述作为历史范围保留。
- 生命周期写入复用权限检查和统一业务锁，批量操作整批回滚；归档只影响管理列表和新选择，不隐藏考生历史考试或已发布成绩。

## 题库与版本

- M2 第一批范围和权限矩阵见 docs/m2-questions.md；test questions 使用独立数据库和真实浏览器验证。
- 公共题库仅管理员可写；教师按当前有效授课课程读取公共题库、维护个人题库；管理员可管理所有题库，学生不得访问题库答案。
- 历史 question_versions 不可修改或删除，运行身份仅 SELECT/INSERT；保存题目必须新增版本并原子更新当前版本。后续试卷引用固定版本 ID，不能跟随当前题目变化。
- 本批题干／答案／解析为纯文本，不解析 HTML；选项和填空使用稳定 UUID；审计不复制题目正文或答案。题库维护不受未激活限制，考试发布／入场另做授权判定。
- M2 第二批见 docs/m2-imports.md；test imports 验证真实上传、Worker 预检／原子导入和图片历史。Excel 限 500 行、2 MiB；图片只接受经解码重编码的 PNG/JPEG，禁止外链／SVG／HTML。文件放 home/files，通过题库权限接口读取，不能暴露为静态目录。
- 导入必须先预检再显式确认；执行时复核权限、租约与重复题，不覆盖旧题。图片引用属于不可变版本；不可删除仍被历史引用的文件。备份同时包含数据库和 home/files；清理机制另行实现，不能按“当前题目不引用”删除历史资源。

## 组卷与试卷版本

组卷与试卷版本约束见 [M2 第三批](docs/m2-papers.md)：教师只维护本人且仍有有效授课关系的课程试卷，管理员可管理全部；学生不能读取教师预览答案。试卷固定引用 question_version_id，题目后续修改不得改变已有试卷。冻结一次后不可解冻／覆盖；修改通过复制为新试卷草稿，保留来源冻结版本 ID。草稿保存、抽题、冻结复用统一写锁、revision 和审计；快照及冻结后内容由数据库触发器与运行角色权限共同保护。冻结不等于考试发布，后续考试须引用冻结版本并另行校验本地授权。`test papers` 使用独立测试库验证接口、权限、事务和真实浏览器。

## 考试发布与名单

- M2 第四批范围见 docs/m2-exams.md；`test exams` 使用独立库验证发布、名单、授权与学生界面。学生接口显式挑选安全字段，不复用教师详情或返回答案／其他考生。
- 草稿按有效授课班级生成启用学生名单并跨班去重；发布时重查权限、冻结试卷、时间、成员与姓名。人员变化必须重新保存并由操作者核对，发布过程不能悄悄更新名单。
- 发布事务在同一连接锁定 license_state 并完全本地验签，不能用吞掉错误的 licenseStatus 替代，也不能在持锁后借第二条连接。需要 exam.core 且授权在开考时仍有效；软件身份、名单人数和同时答题容量分别判断。
- 发布后固定试卷版本、时间、班级与考生快照；只允许开考前取消，取消不能恢复。数据库触发器保护只读内容。发布不分配答题名额；实际入场必须另行校验有效授权并原子分配容量，中途到期继续作答依赖可信入场记录，不能拿发布记录当入场凭据。

## 考生入场与答题

考生答题规则见 [M2 第五批](docs/m2-attempts.md)。入场复核学生身份、固定名单、时间和本地授权，数据库咨询锁原子分配容量；发布凭据不能替代入场授权记录。一人一场一次、一人同时一场，关闭页面不释放名额，交卷或到期释放。已合法入场不因当前软件授权到期而中断；账号权限和截止时间仍须检查。考生接口显式挑选题目字段，不能输出标准答案／解析；图片必须从本人有效答题会话鉴权，不能开放静态文件。保存使用答案 revision 和 mutationId；交卷复核整体 revision，数据库保护已交卷数据。不得记录答案正文到审计。`test attempts` 使用独立库及真实浏览器，开发账号数据不参与测试。

## 阅卷与成绩

范围与规则见 [M2 第六批](docs/m2-grading.md)。Worker 只按已交卷答卷引用的冻结题目判分，整份事务、幂等重试；评分与考生答案分表存储。评分规则 v1：客观题整题全对得分，填空遵守冻结的大小写与首尾空白设置；简答由人工确认，分值使用半分整数单位。教师复用考试所有权与当前有效授课范围，所有评分写入和发布复用统一业务锁、revision、审计。考试结束且所有已交卷答卷评分完整后才可发布；发布后评分和发布记录不可改写／删除，不提供撤回入口。缺考不等于零分，未发布时学生不得获得分数／评语；发布后学生仍不能读取标准答案、题目正文、其他考生或内部评分身份。`test grading` 使用隔离库、真实受限 Worker 与浏览器，不能改动开发账号作测试。

## 成绩统计与导出

范围见 [M2 第七批](docs/m2-reports.md)，数据库保持 V10。只分析已发布成绩，复用考试所有权与当前有效授课权限；学生不得读取全场名单或导出。统计排除缺考、包含实考零分，无实考时均分／合格率返回 null；合格比例仅为查询参数，不改成绩或正式及格线。名单筛选不改变全场及逐题统计，导出全部匹配行而非当前页；姓名与用户名使用发布名单快照。Excel 字符串保持文本，不转换成公式或超链接，不输出题干、答案、评语或评分身份。沿用受限文件处理线程，返回文件前重新鉴权；导出审计只含对象、数量与枚举参数，不含名单或搜索文本。`test reports` 使用独立库及真实浏览器；不新增线上依赖或持久化导出文件。

## 本地授权维护

- 本地管理器授权流程见 docs/m3-license-manager.md，验证命令 test license-manager。原生文件选择、权限检查和预览内容驻留在主进程；渲染层只拿到脱敏摘要与短期预览 ID，不接受任意路径、命令、原文或公钥。
- 新增桌面维护 CLI 必须在加载受限配置前校验管理员权限，继续使用运行数据库身份；不得为授权操作引入所有者凭据、匿名 HTTP 接口或远程验签。
- 预览不写入授权；确认导入同一份预览字节，在 license_state 行锁内复核当前摘要并重新本地验签。取消、超时和旧预览不能导入；无效文件不得覆盖当前授权。提交后通信或水位文件异常按“结果待确认”处理，不能误称原授权一定未变。
- 普通权限拒绝可在本机验证；测试注入的权限/文件选择器适配器不能当作真实提升权限或 Windows ACL 验收，生产不得加入测试权限开关。

## 本地备份与恢复

- M3 第二批见 `docs/m3-backup.md`，使用 `test backup` 验证。仅同机、同实例和当前版本，要求 API/Worker 停止、PostgreSQL 保持运行；不自动强停考试。
- 运行连接通过维护共享锁和持久化标记排斥离线维护，不能绕过 `createDatabase` 创建业务连接；专用备份维护和 PostgreSQL 监督进程的管理连接除外。不要恢复空闲连接自动回收而丢失文件操作期间的保护。
- 备份同时包含数据库和历史附件；恢复先验证 HMAC、设备、版本、摘要及临时数据库，再切换。保留当前授权／信任配置，序号和可信时间只能提高，所有旧会话失效。禁止以恢复未初始化备份重开初始化。
- 不删除维护标记来绕过失败，不按前缀批量清理旧库／旧文件；由恢复日志和数据库 OID 确认归属。测试只能清理自己创建的隔离库和目录。真实 ACL、服务身份、断电与重启需独立环境回归。

## 离线应用升级

离线升级见 `docs/m3-upgrade.md`，`test upgrade` 使用真实旧包和独立数据库验证。安装升级使用独立协调器及维护身份；禁止复用首次安装初始化、改写历史迁移或自动降级数据库。Node/PostgreSQL/WinSW 在本批固定；配置、授权、公钥和历史附件保留。升级 pending 存在时 API 拒绝业务请求、Worker 仅心跳，完成检查后才放行业务。失败保留维护标记、旧程序和完整备份，只允许相同 buildId 续升级；Windows 服务、ACL、Inno 和重启另行验收。

首次安装须在 API 版本/schema、Worker 新心跳及三项服务健康后标记 installed。卸载保留原 data 并标记 uninstalled，不生成用于兼容重装的快照。卸载后在空程序目录重新安装，创建独立 data、实例和信任配置，不处理原数据；禁止旧数据接管。正在使用的安装升级仍保留当前信任和数据，完成前在文件锁及 pending 保护下正常重启 PostgreSQL 加载新监督进程。早期记录见 docs/reliability-016.md，当前规则见 docs/fresh-install-038.md。

首次安装未完成（`phase=configuring`）使用独立修复流程，见 `docs/install-repair.md`；`test install-repair` 覆盖中断续跑与隔离 PostgreSQL 的幂等续初始化。修复先停服务并保存数据冷副本和旧程序，保持配置、DPAPI 凭据和公钥；已有 PG_VERSION 不再 initdb，已完成业务初始化不重开令牌。修复 pending 同样阻断业务，健康检查通过才移除；不得把失败安装伪装成正常升级或删除数据重装。

## 局域网 HTTP

客户 0.1.23 起统一监听 `0.0.0.0`，仅保留应用端口、允许网段及数据库端口；无仅本机模式、HTTPS 或域名配置。数据库和管理器探针继续走回环地址。见 `docs/http-network.md`，运行 `test http-network`。安装升级／修复在停服和备份后转换旧配置，保护原端口、网段、DPAPI、授权和历史数据；原始配置快照仅用于旧版备份校验，不能用于新业务启动。正式安装保持 `production=true` 与 CSRF 校验，Cookie 使用 `metaexam_http_session`、HttpOnly、SameSite=Lax、非 Secure。浏览器 UUID 使用 `getRandomValues`，不能依赖安全上下文专有 API；题库与答题浏览器测试必须覆盖非安全 HTTP 来源。

## 本地诊断

- 客户 0.1.25 起管理器 EXE 使用 `requireAdministrator`，桌面/开始菜单/直接启动均请求 Windows 提升权限。开发进程及供应方不变。打包验证真实 PE manifest 后再签名；普通权限成品回归使用仅测试目录内的原版 Electron 宿主加载未改动 app.asar，不允许修改交付 EXE 或添加生产权限绕过开关。真实 UAC 确认/取消及标准用户凭据另行验收。

本地诊断见 `docs/m3-diagnostics.md`，使用 `test diagnostics` 和 `test desktop` 验证。报告只能逐项挑选固定状态字段，不能复制原始 API 响应、异常、日志、凭据或用户内容。只调用固定回环探针，禁用 Cookie 与重定向；保持超时／体积限制。IPC 不接受路径或 URL，原生文件选择留在主进程；导出禁止覆盖现有文件或写入程序／数据目录。未知不能改写为未激活／未初始化。

## 内部版本交付

GitHub 云端构建和发版见 docs/github-release.md。只有 master 手动工作流可使用 windows-signing 环境；PR 检查不使用 Secrets。两种安装包公开放入同一 Pre-release，禁止覆盖已发布资产。私钥只在临时 runner 导入，必须清理。真实受限令牌测试保留普通权限断言，不使用产品权限绕过开关。首次发布的推送授权仅适用于该任务，后续推送仍遵循用户指令。

客户与供应方安装包统一自签名，规范见 docs/code-signing.md。私密证书备份放 `C:\Users\96227\OneDrive\MetaExam\code-signing`，不得进 Git 或任何安装包。构建签名失败必须中止，不自动创建证书、导入受信任根或回退无签名。程序 Authenticode 与软件授权 Ed25519 密钥隔离；旧包不补签覆盖，新内容提升补丁版本。

交付包保持版本与内容一一对应，`package:win` 禁止覆盖同版本 EXE／SHA256，并用互斥锁保护共享构建目录。新内容提升应用补丁版本；旧包与基线保留供中断续升级和跨版本测试。`test package` 包含最终管理器诊断回归；`test upgrade` 通过 `METAEXAM_UPGRADE_BASELINE` 选择真实旧载荷，不能伪造版本号替代旧程序。

## 供应方离线签发

供应方签发器位于 apps/issuer，独立 Electron 应用与 Node 子进程，使用本机 SQLite 台账；不连接客户 PostgreSQL。签发规则及操作见 docs/provider-issuer.md，执行 test issuer。供应方 UI 通过 packages/ui 的独立 ./issuer 入口加载，客户界面不得导入此入口。私钥以 scrypt/AES-GCM 加密，只在签发子进程内解密；口令不得进入命令行、环境变量、日志或持久化设置。签发事务先提交原始授权字节，再导出；重新导出不能再次签名。序号按实例跨密钥递增，旧实例先核对历史，恢复不得降低本机已知水位。测试只创建临时密钥，不自动生成正式密钥；供应方包不得带真实密钥或台账，客户包不得带签发器。正式客户构建必须明确传入匹配版本、环境和 Ed25519 公钥指纹的信任清单，缺失不能回退测试配置。新信任配置不自动替换已有客户安装的公钥。

## 试点批量导入与考中状态

规则及验收见 `docs/pilot-plan.md`，执行 `test pilot`；短时分档负载使用 `test pilot-load`，不能当作目标机器整场容量承诺。账号导入仅管理员可用，新增学生／教师和已有学生加入现有班级；不覆盖既有密码、姓名和角色。预检文件不落盘，密码哈希只在有界短期内存预览中保留；确认在统一管理锁内重新校验权限和预检快照，整批事务，审计只记录数量并提供重复确认回执。数据库保持 V10。考中状态复用考试权限与固定名单，只返回明确挑选的状态和时间，最近保存不是在线状态，不添加延时、强制交卷或重开答卷入口。

## 代码提交

- 开发工作及相关验证完成后，直接创建本地 Git 提交，无需再次询问是否提交。
- 提交标题和正文使用中文，清楚说明本次修改的目的和内容。
- 提交前检查差异，只纳入本次任务的代码、配置、文档和必要锁文件，不混入无关改动、运行数据或私钥。
- 完成后告知提交号、验证结果及未完成的验收项。推送远程仓库按用户明确指令执行。

<!-- prettier-ignore-start -->

<!-- antd-cli setup start -->
## Ant Design CLI Skill

Use the shared Ant Design skill at `.agents/skills/antd/SKILL.md` before working on Ant Design code in this repository.

The skill teaches agents when and how to call `@ant-design/cli` commands such as `antd info`, `antd doc`, `antd demo`, `antd token`, `antd semantic`, and `antd changelog`.

<!-- antd-cli setup end -->

<!-- prettier-ignore-end -->
