# 客户 0.1.31：修复安装向导启动

0.1.31 未公开发布：云端发现英文 Windows 无法表示中文 PostgreSQL 路径的边界。请使用 0.1.32 或后续版本，见 [路径兼容说明](windows-paths-032.md)。以下保留本轮修复及本机验证记录。

0.1.30 在 InitializeWizard 中提前调用 InstallationDataDirectory，展开尚未初始化的 `{app}`，导致安装向导启动即报内部错误。该错误发生在复制程序、注册服务及初始化数据库之前，无需删除数据来处理。

0.1.31 将安装状态检查延后到目录／网络页面及 PrepareToInstall；向导期间通过 WizardDirValue 读取所选目录，卸载期间继续使用固定 `{app}`。目录页跳过时也会在网络页重新判断保留数据，保持首次安装、覆盖修复、卸载后重装和静默安装行为一致。参考 [Inno Setup WizardDirValue](https://jrsoftware.org/inno-setup/documentation/topic_isxfunc_wizarddirvalue.htm)。

新增 `test installer-startup`：从产品 MetaExam.iss 提取真实 InitializeWizard、ShouldSkipPage、NextButtonClick 回调，使用实际 data-location.iss 编译运行 Inno。回归程序在 PrepareToInstall 明确停止，不写产品注册表、不安装 Windows 服务。旧实现真实退出 1 并复现未初始化常量错误；修复实现抵达准备阶段，按测试设计退出 7。该检查已加入 package:win 的强制打包前置步骤。

0.1.30 云端发布运行 46379810540 已取消，未生成 Release；旧本地包保留，仅用于故障记录，不再推荐安装。0.1.31 继续包含中文路径 PostgreSQL 初始化、安装目录 data、卸载保留与跨盘修复功能，边界见 [重装说明](reinstall-030.md)。签发器保持 0.1.9。

Windows 10 1709 实际 UAC、服务、覆盖修复、卸载重装及重启仍需独立环境验收；向导回归不代表这些项目完成。

本机已通过 typecheck、零警告 lint、format:check、test ci、test installer-startup、test install-repair、package:win、test package 和使用真实 0.1.29 基线的 test upgrade。向导测试覆盖目录页显示／跳过各自的首次安装和保留数据重装；真实 Inno 卸载回归另调用产品数据目录解析，验证卸载阶段仍使用固定安装路径。graphify update 已执行。

本地安装包 `MetaExam-Setup-0.1.31-win-x64-internal.exe`，321448232 字节，SHA256 为 `5a642a42f9e2ab05c8abebf8a8d0f6eacac9083f208aac0f723e3dab98b45db9`。云端重新构建签名，公开发布资产以 Release 摘要为准。
