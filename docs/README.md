# 文档导航

根目录 [README](../README.md) 提供开发和交付入口。源码版本以 [客户配置](../package.json) 和 [签发器配置](../apps/issuer/package.json) 为准；各文档中的版本号、摘要、测试数量和“已验收”只适用于其记录的批次。

## 操作与开发手册

测试分层、迁移对照、隔离 fixture、覆盖率和 JUnit 门禁见 [测试架构](testing.md)。

36 条代码扫描告警的修复对照与本地完整复扫入口见 [CodeQL 安全修复](codeql-remediation.md)。

| 主题             | 文档                                                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 安装与数据位置   | [安装维护入口](installation.md)、[系统兼容目标](windows-compatibility.md)、[HTTP 部署](http-network.md)                                                                                                             |
| 本地管理器       | [交互与维护生命周期](local-manager.md)、[连接与服务控制](manager-services-024.md)、[升级自动退出](manager-auto-exit.md)                                                                                             |
| 初始化与组织管理 | [初始化与登录](m1-acceptance.md)、[账号／班级／课程](m1-management.md)、[编辑／删除／归档](management-lifecycle.md)                                                                                                 |
| 题库与试卷       | [题库](m2-questions.md)、[Excel 与图片导入](m2-imports.md)、[组卷与冻结](m2-papers.md)                                                                                                                              |
| 考试与成绩       | [发布与名单](m2-exams.md)、[入场与答题](m2-attempts.md)、[阅卷与发布](m2-grading.md)、[统计与导出](m2-reports.md)                                                                                                   |
| 试点             | [批量导入、考中状态及负载边界](pilot-plan.md)                                                                                                                                                                       |
| 授权             | [客户授权维护](m3-license-manager.md)、[供应方签发器](provider-issuer.md)、[内部测试签发](../provider/README.md)                                                                                                    |
| 数据维护         | [备份恢复](m3-backup.md)、[离线升级](m3-upgrade.md)、[未完成安装修复](install-repair.md)、[脱敏诊断](m3-diagnostics.md)                                                                                             |
| 构建与发布       | [自签名与证书](code-signing.md)、[GitHub 发布](github-release.md)、[质量检查](code-quality.md)                                                                                                                      |
| 开发与设计       | [开发指引](../AGENTS.md)、[命令说明](commands.md)、[工具目录](../tools/README.md)、[安装目录](../installer/README.md)、[官方工具](ai-development.md)、[产品](../PRODUCT.md)、[界面](../DESIGN.md)、[品牌](brand.md) |

功能手册中的旧包验证段落是历史证据。安装路径、网络、签名和发布流程若与早期记录不同，以对应的当前操作入口为准；不要直接套用历史包名或目录。

## 版本与历史记录

当前 CI 重设计的本地验证与云端待验收范围见 [工作流重设计验收](workflow-redesign-validation.md)。

| 范围                              | 记录                                                                                                                                                                                      |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.1.46 分阶段体验优化             | [实现、验证与交付记录](experience-release-046.md)                                                                                                                                         |
| 0.1.37～0.1.39 安装目录与覆盖规则 | [旧数据接管](installation-history.md#0137-安装目录与旧数据接管)、[全新安装](installation-history.md#0138-卸载后全新安装)、[覆盖安装](installation-history.md#0139-覆盖安装与阶段进度)     |
| 0.1.30～0.1.32 安装故障           | [数据目录与重装](installation-history.md#0130-数据目录与卸载重装)、[向导启动](installation-history.md#0131-安装向导启动)、[路径兼容](installation-history.md#0132-系统代码页与数据库路径) |
| 0.1.29 Windows 10 范围与依赖      | [兼容扩展记录](windows10-all-versions.md)                                                                                                                                                 |
| 0.1.24～0.1.27 管理器             | [连接／服务控制](manager-services-024.md)、[交互修复](local-manager.md)、[自动退出](manager-auto-exit.md)                                                                                 |
| 0.1.23 HTTP 转换                  | [验证记录](http-network-status.md)                                                                                                                                                        |
| 0.1.19 Web 界面                   | [界面调整](web-019.md)                                                                                                                                                                    |
| 0.1.17 管理器托盘                 | [首次交付记录](manager-017.md)                                                                                                                                                            |
| 0.1.16 安装可靠性                 | [修复记录](reliability-016.md)                                                                                                                                                            |
| 0.1.9 Server 2025 安装            | [依赖、锁与退出码故障](server2025-installation-fix.md)                                                                                                                                    |
| 早期系统范围                      | [兼容验证记录](windows-compatibility-validation.md)                                                                                                                                       |
| 早期云端与签名交付                | [GitHub 首次发布](release-history.md#015-首次云端预发行)、[自签名交付](release-history.md#014-自签名内部交付)                                                                             |
| M3 早期升级与诊断                 | [升级验证](m3-upgrade-status.md)、[0.1.2 交付](m3-release-012.md)                                                                                                                         |
| M0／M1                            | [第一阶段状态](phase1-status.md)、[原验收清单](phase1-acceptance.md)、[M1 第一批确认](m1-status.md)                                                                                       |
| 早期 UI 与复查                    | [Ant Design 接入](ui-ant-design.md)、[2026-11-26 修复](review-fixes-2026-11-26.md)                                                                                                        |
| 原始规划                          | [技术架构与开发计划](考试系统技术架构与开发计划_NodeJS_React版.docx)，不是当前完成状态                                                                                                    |

历史记录保留验收范围、包摘要和故障证据，不因新版本通过而改写。旧版“未签名”“未实现”“仅同卷”“HTTPS”等措辞需结合记录版本阅读。当前数据为 V12，编辑／删除／回收站规则见 [管理记录生命周期](management-lifecycle.md)；路径修复涉及的 Windows 10 1709 实际服务、卸载重装及系统重启仍需独立环境回归。
