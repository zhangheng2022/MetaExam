# M1 第一批交付记录

> 历史验收记录：以下状态只适用于 2026-11-25 的 M0／M1 第一批，不代表当前功能范围、签名状态或后续安装变更已验收。当前操作与版本记录见[文档导航](README.md)。

日期：2026-11-25。代码、本机自动验证、用户本机功能验收及独立环境验收已完成；M0 完成，M1 第一批验收完成。

## 用户本机验收确认

2026-11-25，用户明确反馈“本机已验收完成”。随附截图显示已进入个人信息页，账号为 admin、角色为管理员；据此记录 M1 第一批本机功能验收通过。该记录来自用户验收反馈，本次未重新执行测试，也不将截图视为文件 ACL、并发初始化或独立安装环境的验证证据。

## 用户独立环境验收确认

2026-11-25，用户在收到独立环境验收步骤后明确反馈“已验收”，据此记录独立环境整体验收通过，关闭 M0 和 M1 第一批的验收事项。本次确认未附逐项结果、环境版本、安装包哈希或日志；不据此补写逐项执行记录，也不表述为开发代理重新执行了安装、ACL、HTTPS 或重启测试。下列本机自动验证结果仍为原有验证记录。

## 已交付

- V1→V3 有序迁移，V1 SQL/校验和与已有数据兼容；Drizzle 声明补全，维护角色迁移、运行角色 DML 分离。
- 账号、角色权限、会话、初始化状态、持久限流、审计、班级课程和授课关系的数据基础。
- Electron 初始化向导及受限 IPC；管理员/SYSTEM 文件 ACL 的生成流程、一次性令牌消费和换发。
- 官方 `@nestjs/authentication` 0.1.6、`@nestjs/authorization` 0.1.4；PostgreSQL Cookie 会话、默认 scrypt、CSRF、权限与限流。
- React Router 8.5.3 的登录、个人信息、改密和退出页面，Ant Design 默认蓝色；原诊断状态页保留在 `/status`。
- 安装版维护迁移命令、新内部 EXE、payload 内容扫描和隔离运行检查。

## 本机验证结果

| 项目                                    | 结果                                                                        |
| --------------------------------------- | --------------------------------------------------------------------------- |
| build / typecheck / lint / format:check | 通过                                                                        |
| test                                    | 20 项通过，含禁止 TCP/fetch 后本地授权验证                                  |
| test:m1                                 | 7 个测试文件全部通过；使用独立数据库和临时数据目录                          |
| test:integration                        | 10 项通过；已改为独立库，保留任务重启恢复、本地验签和 Electron 退出存活验证 |
| test:ui                                 | 原状态页 9 项回归通过                                                       |
| test:dev                                | 9 项完整启动/监听/共享包/Vite 热更新/错误恢复通过，探针源码已恢复           |
| Ant Design CLI 检查                     | 新共享身份表单 0 条问题                                                     |
| package:win                             | 内部 Windows x64 EXE 生成成功，未执行安装器                                 |
| test:package                            | 7 项通过；新增包内初始化、登录、管理员接口及改密撤销，使用独立库            |
| payload 扫描                            | 1875 个文件、11 个 Electron ASAR 条目；私钥 0、签发工具 0                   |

包：`artifacts/MetaExam-Setup-0.1.0-win-x64-internal.exe`，243588895 字节，附同名 `.sha256`。内部包未正式签名，客户 payload 不含测试账号、数据库配置或初始化令牌。版本仍为内部 0.1.0；按本次生成时间和 SHA-256 区分早期包。

结果文件：`artifacts/m1/browser-results.json`、`artifacts/m1/login-mobile.png`、`artifacts/integration-results.json`、`artifacts/ui-results.json`、`artifacts/dev-watch-results.json`、`artifacts/package-smoke-results.json`、`artifacts/payload-scan.json`。生成物不纳入 Git，测试步骤在仓库中可重复执行。

构建保留两类非阻断提示：前端 chunk 超过 500 KB，以及桌面 Vite 配置未来 native loader 的 CommonJS 兼容提示。没有通过关闭检查来规避错误。

先前自动验证阶段未在开发机注册 Windows 服务、修改防火墙、进行系统重启或执行提升权限的令牌发放。用户随后确认本机功能验收完成；普通权限 Electron 拒绝初始化的自动测试及用户功能验收，不等于已验证真实文件 ACL 的标准用户/管理员隔离。

启动、初始化和后续回归清单见 [M1 验收与维护步骤](m1-acceptance.md)。本批没有管理员忘记密码恢复、账号/组织管理页面、题库或考试功能；验收完成不代表整个 M1 或正式发布完成。
