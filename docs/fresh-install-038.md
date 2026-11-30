# 0.1.38 卸载后全新安装

当前尚未正式上线，按用户要求简化安装协议：卸载后重新安装不再兼容、迁移或接管原数据。此前 0.1.37 的保留数据换目录重装方案停止使用。

## 使用方式

1. 完成原安装的卸载。原 data 保留在原处，不自动删除。
2. 选择一个空程序目录安装，例如 `D:\MetaExamNew`。新配置、数据库、附件和日志位于 `D:\MetaExamNew\data`。
3. 新安装独立初始化管理员并导入匹配新实例的授权。旧账号、授权和题库不会自动出现。

旧目录及 ProgramData 不扫描、不读取、不修改；不提供保留数据选择页或 installation-location.json 回退。目标有已卸载数据、未知文件或其他安装的记录时拒绝覆盖，提示选择空目录。固定产品服务仍存在时拒绝新安装，须先完成原安装的卸载。

仍在使用的 app/data 安装支持原目录升级；当前首次安装未完成（configuring）支持原目录修复。已有数据库不重新 initdb，维护锁、备份、pending 门禁及同包续跑规则保留。CLI 同样拒绝 data 位于程序目录之外。旧布局不提供自动兼容路径。

## 服务配置失败反馈

首次安装由受限启动入口返回阶段、固定错误码和退出码，实际 Inno 回调将它们写入 Setup Log 并显示在失败弹窗。阶段区分目录权限、服务注册、服务权限、配置、防火墙、数据库启动、初始化令牌和健康检查。失败仍返回非零退出码，不提交成功快捷方式或安装位置。

结果不复制子进程 stderr、异常原文、配置或密码。原截图只有通用服务配置失败，受保护 setup.log 无法在当前会话读取，故不能确认其具体根因；本批不把诊断增强宣称为已解决该现场故障。

## 验证边界

自动化使用隔离目录、临时凭据和普通进程；真实 Inno 回调使用测试服务适配器，不操作开发机产品服务。检查旧数据未改变、空目录要求、当前安装修复、中文路径、错误脱敏、非零退出码及成功后提交位置。

独立 Windows 环境仍须验证 UAC、Program Files 与 D 盘路径、实际服务注册和 ACL、首次启动、卸载后新目录安装及系统重启。旧包和真实 0.1.37 载荷保留；不推送或发布。

## 本地交付验证（2026-11-30）

已通过 build、typecheck、零警告 lint、format:check、安装修复（48 项引擎／健康／卸载测试及实际 Inno 目录、隔离数据库初始化）、installer-startup、installer-result、http-network、desktop、manager-services、backup、ui、integration、package:win、test package。构建内系统兼容及依赖检查通过；Vite 仍提示现有大 chunk 警告，未影响构建。

`test upgrade` 使用保留的真实 0.1.37 载荷与本地 app/data 布局，验证 pg_dump 备份、启动失败续跑、API/Worker 维护门禁，以及课程、授权、配置和公钥保留。Graphify 已更新；不支持文件类型等图索引提示不代表实机安装验收。

- 安装包：`artifacts/MetaExam-Setup-0.1.38-win-x64-internal.exe`，316024752 字节。
- SHA256：`e8d0e0c4e698cc4075edcdbd2232ec27f4fc1ac480a4e7bcae725d049d2687af`。
- buildId：`4191de36493c17fbb9110fc7665848ae619c53c6f95b2ad20f52978dd1c3dffa`。
- 旧 0.1.37 EXE 与 `artifacts/upgrade-baseline-0.1.37` 保留，不覆盖旧包。

首次云端发布运行 46419214402 在打包前的测试阶段失败：服务错误反馈夹具使用中文目标路径，英文 Windows 代码页先返回 DATABASE_PATH_ENCODING_UNSUPPORTED。改为 ASCII 目标，使该用例实际进入模拟服务失败；中文路径发现和原有代码页接受／拒绝测试保留，未放宽产品路径检查。
