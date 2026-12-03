# Windows 安装与运行兼容目标

> 0.1.23 起统一局域网 HTTP，不再配置仅本机模式、域名或 HTTPS 证书。当前网络操作和回归以 [HTTP 部署说明](http-network.md) 为准；下文旧批次 HTTPS 记录保留历史含义，不作为新版验收结论。

客户 0.1.29、供应方签发器 0.1.9 起将 Windows 10 目标从仅 22H2 扩展为全部正式版本，包含用户反馈的 1709（16299.1127）。目标表示安装器允许的系统范围，不等于所有系统已经完成实机验收；本批见 [Windows 10 扩展记录](windows10-all-versions.md)，早期扩展历史见 `windows-compatibility-validation.md`。原有 M0/M1 验收不自动延伸至新增系统或新包。

| 系统                | 版本与架构                                          | 安装类型             |
| ------------------- | --------------------------------------------------- | -------------------- |
| Windows 10          | 1507～22H2 全部正式版本，含对应 LTSB/LTSC，原生 x64 | Client               |
| Windows 11          | 保留 build 22000 及以上的原生 x64 范围              | Client               |
| Windows Server 2016 | build 14393，原生 x64                               | 带桌面体验（Server） |
| Windows Server 2022 | build 20348，原生 x64                               | 带桌面体验（Server） |
| Windows Server 2025 | build 26100，原生 x64                               | 带桌面体验（Server） |

Windows 10 基础 build 为 10240、10586、14393、15063、16299、17134、17763、18362、18363、19041、19042、19043、19044、19045；累积补丁不改变此判定。预览版／未知 build、Server 2019、其他服务器 build、Server Core（包括安装 App Compatibility FOD 的 Core）、ARM64 模拟运行、32 位和无法确认的系统均不支持。此范围仅用于安装与运行，不改变 Web 浏览器目标，也不声明所有 Windows SKU、域策略或未来版本均已验证。

客户交付从 0.1.62 起支持 Server 2016 桌面体验。0.1.61 候选包在重启后因安装记录缺少 PostgreSQL 服务账户的读取权限而启动失败。0.1.62 在发布安装记录前设置该权限。2026-12-03 在断网的 Server 2016 Standard Evaluation 桌面体验 x64（14393.693）上，用 0.1.60 原始载荷验证了 Node 启动、PostgreSQL 18.7 新库读写与备份恢复、PNG 转 JPEG 和管理器窗口及托盘。该记录仅覆盖上述载荷和补丁组合。

## 安装检查

客户安装器使用 `installer/inno/windows-compatibility.iss`，在 `InitializeSetup` 检查 Windows 版本、产品类型、原生架构及 64 位系统注册表 `InstallationType`。服务器必须为 `Server`；缺失、读取失败或未知值拒绝，不能靠检测某个 GUI 可执行文件判定桌面体验。系统产品类型使用系统 API，不解析本地化产品名称。

不支持时，在复制业务文件、运行 VC++ 安装器或修改服务之前退出；交互模式显示原因，`/VERYSILENT /SUPPRESSMSGBOXES /LOG=<日志路径>` 同样失败并在日志中记录固定错误分类。初始化检查拒绝的退出码为 1；Inno 原生系统／架构前置检查也会非零退出。生产安装器没有模拟系统或跳过检查的参数。卸载不增加此检查，以免妨碍已有安装的清理。

客户安装仍要求管理员，程序与数据分目录，服务使用既有虚拟账户；供应方签发器以便携 ZIP 交付，普通用户解压运行。不自动启用桌面体验或修改安全策略。客户安装在 PrepareToInstall 阶段检测 .NET Framework 4.6.2（Release ≥ 394802）和 VC++ x64 14.44.35211.0；缺少或过旧时运行包内微软离线安装程序，SHA256 固定并在执行前核对。依赖足够时跳过；执行后重新检查，失败返回非零且不复制业务文件。3010／1641 先要求重启，然后重跑相同安装包，不强制重启、不创建登录自启动；本次进程内重试保持重启要求。用户须完成 Windows 重启，不能仅关闭并重开安装器代替重启。供应方 Electron 自带运行文件，不依赖 WinSW 或 .NET，因此不附加此管理员安装流程。

## 锁定依赖与支持边界

保持 Node.js 24.22.3、PostgreSQL 18.7-1、Electron 45.5.0、WinSW 2.14.0（NET462）和 Inno Setup 6.7.4，不降级或升级技术栈。现有 Windows PowerShell/CIM、服务管理、ACL 与 .NET 运行条件需在实际系统确认。

- [Node.js 24 支持说明](https://github.com/nodejs/node/blob/v24.x/BUILDING.md)列出 Windows 10/Server 2016 及以上 x64，同时明确不支持已结束厂商支持的系统。项目允许的 Windows 10 版本不等于获得全部依赖的上游支持；操作系统维护与安全更新由部署方管理。
- WinSW NET462 要求 .NET Framework 4.6.2。Windows 10 1507／1511 的内置版本不足，[微软离线安装包](https://dotnet.microsoft.com/en-us/download/dotnet-framework/thank-you/net462-offline-installer)可补装；1709 内置 4.7.1，通常直接跳过。官方[版本与依赖](https://learn.microsoft.com/en-us/dotnet/framework/install/on-windows-and-server)、[安装退出码](https://learn.microsoft.com/en-us/dotnet/framework/deployment/deployment-guide-for-developers)为实现依据。
- [PostgreSQL 官方 Windows 下载页](https://www.postgresql.org/download/windows/)列出 PostgreSQL 18 的 EDB 测试平台为 Server 2022/2025，并说明同类桌面系统通常可运行；桌面目标仍需本项目实测。
- [Electron 兼容变更说明](https://www.electronjs.org/docs/latest/breaking-changes)说明 Electron 23 起要求 Windows 10 或更高；这一最低条件不替代锁定 Electron 版本在目标系统上的实际验证。
- 版本／架构识别依据 [GetWindowsVersionEx](https://jrsoftware.org/inno-setup/documentation/topic_isxfunc_getwindowsversionex.htm) 和 [ProcessorArchitecture](https://jrsoftware.org/inno-setup/documentation/topic_isxfunc_processorarchitecture.htm)；服务器 GUI 边界见 [Microsoft 安装选项](https://learn.microsoft.com/en-us/windows-server/get-started/install-options-server-core-desktop-experience)。

## 回归与独立验收

`./tools/run.ps1 test compatibility` 用锁定 Inno 编译独立测试安装器，执行产品共用 Pascal 判断，覆盖允许／拒绝边界、真实开发机只读识别、静默拒绝与拒绝后无文件复制。测试只在 artifacts 下写自己的探针文件，不安装产品、修改服务或写系统注册表。客户打包执行此检查。

分别准备各目标系统的可还原独立环境，禁止在开发机做服务安装测试。逐项记录操作系统版本/版本号/架构/安装类型、包版本、SHA256、时间、结果及失败原因：

1. 客户断网净机安装、UAC 与普通权限拒绝、程序/数据 ACL、三项服务启动及重启自启、VC++/.NET 运行条件。
2. 初始化、登录、真实设备指纹、授权导入及重启验签；局域网 HTTP、学生入场、保存、交卷和成绩流程。
3. 停止 API/Worker 后备份恢复，保留附件、授权与可信水位；诊断导出、卸载保留数据和重新安装。
4. 供应方普通用户解压便携 ZIP，用测试密钥验证启动、签发与重复签发结果一致。正式客户包的激活由供应方在离线环境签发。
5. 对已有系统使用真实旧包做中断续升级，保留配置、公钥、数据与历史附件。旧客户包的 Windows 11 限制使其无法正常安装到部分新增系统，这些系统先做新安装，不伪造旧版本或绕过旧安装器。今后再用真实支持该系统的旧包回归升级。
6. 在独立的不支持系统上运行交互和静默安装，确认非零退出、日志原因以及没有业务文件、运行库或服务变更。

签名和证书信任按 `docs/code-signing.md` 验证，自签名通过不等于系统已信任。开发机只执行普通进程、隔离数据库和包内容回归；独立环境未提供时保留待验收状态。
