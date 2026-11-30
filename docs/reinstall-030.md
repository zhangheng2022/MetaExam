# 客户 0.1.30：中文路径、数据目录与卸载重装

**0.1.30 存在安装向导启动缺陷，不再推荐安装。请使用 0.1.32 或后续修复版本。** 原因和回归见 [安装向导修复](installer-startup-031.md)和[路径兼容说明](windows-paths-032.md)。以下保留本轮实现及历史验证记录。

供应方保持 0.1.9，数据库保持 V10，Node/PostgreSQL/WinSW 不变。本次不推送或发布。

## 行为

- 全新安装把配置、数据库、附件、日志与维护副本放到 `<安装目录>\data`，例如 `D:\MetaExam\data`。该目录单独设置受保护 ACL；程序目录的读取权限不向其泄露数据库口令。
- 卸载保留 data、安装实例、DPAPI 凭据、公钥快照和版本记录；重装原目录重用这些内容，不重置账号、不重复初始化已有数据库。安装位置另记在 HKLM 的 MetaExam Installation 项，卸载不移除，便于下次定位保留数据。
- 旧版本 ProgramData 数据原地保留并识别，不静默搬迁。程序在 D 盘、数据在 C 盘的旧安装支持修复；程序旧副本与中断暂存目录留在程序所在卷，以确保组件替换使用同卷原子重命名。数据库冷副本仍保留在原数据目录。
- 只允许固定 `app\data` 子目录或原先与程序分离的数据目录。不能将 server、runtime、程序根或候选载荷当作数据目录；路径重解析、服务身份、安装归属、配置摘要和维护锁约束继续保留。
- 管理器的初始化、服务、连接、授权、备份和诊断统一选择本安装 data；旧安装回退 ProgramData；开发环境继续保留 METAEXAM_CONFIG。

## 中文路径故障

0.1.29 的用户日志显示 `D:\软件安装目录\MetaExam` 下 initdb 的后置初始化报 `invalid byte sequence for encoding "UTF8": 0xc8 0xed`。PostgreSQL 的 initdb 把 share 中 sql_features.txt 的绝对路径直接嵌入 SQL COPY，Windows ANSI 编码的中文路径与数据库 UTF8 不匹配。参考 [PostgreSQL initdb 源码](https://github.com/postgres/postgres/blob/REL_18_STABLE/src/bin/initdb/initdb.c)。

修复使用 initdb 官方 `-L` 参数，把只读公开初始化输入复制到唯一 ASCII 临时目录。目录在复制前限制为当前运行身份、System 和 Administrators，调用后清除；数据库及密码文件仍留在受保护的数据目录，不降低数据库编码、不启用 trust、不修改 Windows 系统区域设置。如果系统临时根目录自身不是 ASCII，明确失败，不能假称兼容。

同时明确 Windows PowerShell 标准输入／输出的 UTF8 编码，避免中文安装路径在服务查询、ACL、初始化令牌、网络维护和管理器退出操作中损坏。

## 卸载失败与恢复

卸载先校验本安装服务路径与虚拟账户，禁用三项服务自动启动及失败重启，再依次等待 Worker、API、PostgreSQL 停止。全部停止后才删除服务注册、提交 uninstalled；停服失败不强杀、不清数据，不把失败当成卸载完成。

对已经安装的 0.1.29，旧卸载器不会自动获得修复。若仍提示卸载取消，先把 0.1.30 安装到原目录，完成未完成安装修复，再使用更新后的卸载器。若旧版已成功卸载，同样选择原目录，使用保留数据重装。修复开始后失败必须使用同一 buildId 继续，不删除维护标记。

旧版数据不会自动迁至 app\data；保留旧数据的重装不是全新空白安装。清理旧实例或更换数据位置需要单独的显式数据处理流程。

## 验证边界

测试使用隔离目录、临时数据库和普通进程，不操作开发机 Windows 服务。新增覆盖原生 Inno 路径选择、安装目录内数据卸载／中断重装、跨卷组件切换、服务重启禁用／停服失败、管理器配置位置，以及真实中文程序／数据／密码路径下初始化和正常停库。

Windows 10 1709 上的 UAC、服务账户临时目录 ACL、旧安装覆盖修复、真实卸载重装、系统重启与普通用户权限仍需在用户的独立环境验收。普通进程测试不代表这些项目已通过。

## 本机验证与交付

- build、typecheck、零警告 lint、format:check、test desktop、test integration、test backup 通过。
- test install-repair 的 59 项引擎／健康／卸载测试、真实 WinSW 配置解析、真实 Inno 路径选择、管理器路径解析、中文程序／数据／密码路径 PostgreSQL 初始化及正常停库通过。另用产品完整 UninstallDelete 节运行真实 Inno 安装→卸载→重装，确认程序文件删除、data 保留。此隔离安装器不注册服务、不写产品注册表、不替代完整产品独立安装验收。
- `METAEXAM_TEST_PROGRAM_PARENT=D:\` 下修复测试 43 项通过，实际跨 C/D 卷组件切换中断后可继续，原数据不搬迁。
- test upgrade 使用已完整校验的 0.1.29 原始载荷，覆盖实际 pg_dump、API/Worker、启动失败续跑、维护门禁及课程／配置／公钥／授权保留；安装目录内 data 的升级引擎回归同时通过。
- package:win 和最终 test package 通过。第一次 test package 中 Restart Manager 窗口事件断言失败；单独 test manager-exit 通过后，串行重跑完整 test package 通过，未删除断言或跳过测试。该事件时序仍应在独立环境复核。
- graphify update 已执行。旧 0.1.29 安装包及其真实升级基线保留。

客户安装包：`artifacts/MetaExam-Setup-0.1.30-win-x64-internal.exe`，321448256 字节。

SHA256：`a4a95606b5ab9e476cd97eb6150498e58d069ae70ba583f0b654c495bbf987a3`。
