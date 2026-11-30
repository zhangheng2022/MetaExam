# Windows 10 全版本目标与离线依赖补装

2026-11-30，客户 0.1.29／供应方 0.1.9。用户实机为 Windows 10 专业版 1709 x64，build 16299.1127，原安装器因仅允许 22H2 拒绝。此次允许 1507～22H2 的 14 个正式基础 build，包括对应 LTSB/LTSC；服务器产品类型仍只允许 Server 2022/2025 桌面体验，ARM64、x86、预览版及未知 build 继续拒绝。

## 缺失依赖自动安装

客户包在复制程序、注册服务或初始化数据库之前检查运行库，不依赖尚未能启动的 Node/WinSW。新装、升级及修复均先走同一 PrepareToInstall 流程：

- .NET Release 低于 394802 时，运行微软 .NET Framework 4.6.2 离线安装程序；已有更高版本不降级。
- VC++ x64 低于锁定包 14.44.35211.0 或未安装时补装，不再仅检查 Installed=1。
- 两项包均固定官方字节及 SHA256，客户断网可安装；安装后重新读取注册表核实。VC 返回 1638 只有复查版本足够才接受。
- 失败或取消时停止，不复制业务文件、不执行服务设置；退出码为 7。返回 3010/1641 时标为需要重启，静默模式返回 8；实际重启后重跑同一包继续。依赖命令均带 norestart，无强制重启或登录启动项。同一安装进程内重试不能跳过重启要求。
- 依赖日志写入本次安装临时目录的 MetaExam-dotnet.log／MetaExam-vc.log；主安装日志记录固定依赖名与退出码。微软安装失败不通过忽略退出码继续。

新增 .NET 使用微软当前下载页指向的 SHA2 离线包，已核对 Authenticode 为 Microsoft Corporation 且 Valid，摘要 `8550e370db2400aedb4397e9958f12041def3bb63c03cc7625ce07e09f42303e`。只增加缺失的 WinSW 前置组件，不变更 Node、Electron、PostgreSQL、WinSW 版本、数据库 V10 或业务数据。

## 验证与边界

`test compatibility` 执行实际共用 Pascal 判定，覆盖 38 个接受／拒绝边界；`test prerequisites` 在真实 Inno 中用隔离适配器验证 13 条安装、跳过、错误、复查及重启路径，检查失败前没有业务文件复制。测试不在开发机安装系统运行库或服务。`test package` 核对包内依赖摘要，成品与签名回归另行记录。

真实 Windows 10 1709 需要优先验证依赖检测、全新安装、管理器启动、API／Worker／PostgreSQL、局域网访问和系统重启。1507／1511 还需缺少 .NET 的断网补装和重启回归；其余 Windows 10 正式版本、LTSB/LTSC 及各目标系统的实际 DLL/API、ACL、服务、备份恢复、升级和卸载仍待独立验收。允许安装和模拟版本判定通过不代表全部系统已实测兼容，也不改变上游已结束支持版本的政策。

原 0.1.27 本地载荷保留为 `artifacts/upgrade-baseline-0.1.27`，用于真实旧载荷升级回归；旧 EXE 不覆盖。本批不自动推送或发布。

## 本机验证结果

以下均已通过：build、typecheck、零警告 lint、format:check、test ci、test compatibility（38 项）、test prerequisites（13 条实际 Inno 流程）、test installer-result、package:win、package:issuer、test package、test issuer:package、test signing --packages，以及真实 0.1.27 → 0.1.29 的 test upgrade（备份、启动失败续跑、维护门禁及课程／授权／配置／公钥保留）。包内管理器诊断和自动退出回归通过；没有在开发机安装系统依赖或注册产品服务。构建保留既有 Vite 配置／chunk 提示，没有隐藏警告或升级技术栈。

| 本地签名安装包                                               | SHA256                                                             |
| ------------------------------------------------------------ | ------------------------------------------------------------------ |
| `artifacts/MetaExam-Setup-0.1.29-win-x64-internal.exe`       | `583f5ac77fef7199257f04304a782594fc8f5857a01d488529aaab6e35645671` |
| `artifacts/MetaExam-Issuer-Setup-0.1.9-win-x64-internal.exe` | `7309e61ae67a8c86631f0f9a40f1b74cc2634e23a3653976e72e18863189e490` |

日志位于忽略提交的 `artifacts/windows10-*.log`，实际依赖安装／重启及旧系统运行状态仍按上方独立验收清单确认。
