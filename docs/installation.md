# 安装与维护入口

本文描述当前源码的部署行为；故障过程与各批验证保留在[文档导航](README.md)的历史记录中。系统范围见 [Windows 兼容目标](windows-compatibility.md)，安装包信任见 [程序签名规范](code-signing.md)。

## 安装与数据位置

- 全新安装数据固定放在 `<安装目录>\data`，例如 `D:\MetaExam\data`，包含配置、数据库、附件、日志及维护副本，独立设置受保护 ACL。
- 旧安装继续使用原 `%ProgramData%\MetaExam` 数据，不自动搬迁。程序和数据可以在不同卷；升级／修复时程序切换副本留在程序卷。
- 卸载保留数据、配置、凭据、授权公钥及版本记录。0.1.37 起，已完成卸载的安装允许选择新的程序目录，数据仍留在原处；正在使用的安装升级、未完成首次安装修复仍使用原程序目录。不能以重装重置账号或清空数据库。
- 安装前检查路径能否由当前 Windows 系统代码页表示。英文系统建议 `D:\MetaExam` 等英文路径；中文系统可使用其代码页能表示的中文路径。不支持任意系统下的任意 Unicode 路径，也不自动修改系统区域设置。
- 客户包离线补装缺少的 .NET 4.6.2 和 VC++ x64 运行库。若提示重启，完成 Windows 重启后重跑同一安装包。

管理器先读取安装器生成的 `installation-location.json` 公开位置提示；旧包继续识别本安装 `data` 或原 ProgramData。受限维护在读取凭据和操作服务前独立核对受保护安装记录。开发环境使用 `METAEXAM_CONFIG`。本次目录协调与故障恢复见 [0.1.37 目录修复](installation-directories-037.md)。

安装器的“Existing data”页默认自动发现保留数据；发现多个记录时明确选择包含 `installation.json` 的数据目录。这里选择已有数据，不提供搬迁数据库功能。注册表只是发现线索，以 UTF-8 读取的安装记录和维护记录确定归属。

## 日常维护

安装版通过 `http://服务器IP:端口` 访问，默认端口 3000、允许网段 LocalSubnet，数据库仅回环监听。见 [HTTP 部署说明](http-network.md)。

管理器默认请求管理员权限，关闭窗口进入托盘。整套启动按 PostgreSQL → API → Worker，停止按反序；停止／重启需要确认，会中断访问。API 不可用时仍可使用服务控制。普通权限只允许状态与地址等受限读取，详见 [连接与服务控制](manager-services-024.md) 和 [管理器说明](local-manager.md)。

备份／恢复须仅停止 API/Worker，保持 PostgreSQL 运行。管理器不提供单项服务控制，需按[备份手册](m3-backup.md)准备服务，不能用整套“停止服务”代替。备份包含数据库与历史附件，仅支持同机、同实例及当前版本。

维护 CLI 须在管理员 PowerShell 中指定**实际**安装及数据目录。以下仅示例全新 D 盘安装；旧安装的数据路径应使用原 ProgramData：

```powershell
$appRoot = 'D:\MetaExam'
$dataRoot = Join-Path $appRoot 'data'
$env:METAEXAM_CONFIG = Join-Path $dataRoot 'config.json'
& (Join-Path $appRoot 'runtime\node.exe') --use-system-ca (Join-Path $appRoot 'server\cli.cjs') license-status
```

## 升级、修复与卸载失败

正常升级与未完成安装修复是独立流程，已有数据库不能重新 initdb。升级保留本机配置、安装实例、授权和历史数据；修复保留旧程序及数据冷副本。流程见 [离线升级](m3-upgrade.md) 和 [安装修复](install-repair.md)。

失败后保留维护标记、原数据、旧程序及原始安装包。存在未完成升级／修复时，按记录使用相同 buildId 的包续跑；不要重建同版本包、删除标记、强杀服务或安装更旧版本绕过检查。管理器的[脱敏诊断](m3-diagnostics.md)可协助确认实际状态。

旧卸载器无法安全停止服务时，使用适用的新修复包在**原目录**完成修复，再使用修复后的卸载器；若已有维护未完成标记，先按上面的同包续跑规则处理。卸载仍保留数据，不手工移动或删除数据库。0.1.30／0.1.31 的故障与修复边界见 [0.1.32 记录](windows-paths-032.md)。

自动化验证不等于实际安装验收。UAC、服务身份与 ACL、Windows 10 早期版本、物理 DPI、卸载重装和系统重启须在独立环境按影响范围回归；原 M0／M1 的验收不自动覆盖后续版本。
