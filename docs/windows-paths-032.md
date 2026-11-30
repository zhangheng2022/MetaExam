# 客户 0.1.32：Windows 系统代码页与数据库路径

0.1.31 云端运行 46381600398 在普通权限 PostgreSQL 初始化测试失败，发布未执行。英文 Windows 的 ANSI 代码页不能表示中文测试目录，initdb 的原生参数变成问号，无法找到自身及 postgres。它与中文 Windows 上已修复的 UTF8 COPY 路径错误不同；只复制 share 输入不能解决不属于系统代码页的路径。

0.1.32 在安装复制文件之前检查程序／数据路径能否由当前 Windows ANSI 代码页严格编码。不能表示时明确拒绝，提示新安装使用 `D:\MetaExam` 等英文路径；已有数据不得直接移动或删除。数据库初始化入口再次检查二进制、数据、密码文件路径，在创建临时目录或启动 initdb 之前拒绝。不会自动改系统语言或启用系统 UTF8 设置。

中文 Windows 上，系统代码页可以表示的中文目录继续受支持，初始化保持 UTF8 数据库并使用受限 ASCII share 输入。英文 Windows 应使用英文路径；支持对应系统代码页的非 ASCII 路径，例如西欧代码页的 é。此版本不声称支持任意 Windows 语言下的任意 Unicode 路径。

真实数据库测试选择当前代码页确实能表示的非 ASCII 路径：中文系统仍使用原来的中文目录，西欧系统使用带 é 的目录。不能表示的候选必须由产品初始化函数明确拒绝，且不产生数据目录；不会忽略初始化失败或改为 ASCII 路径逃过原来的 COPY 编码问题。Inno 启动回归同时调用生产路径检查，覆盖普通 ASCII、空格、单引号、美元符号及中文路径的本机编码结果。

客户版本提升到 0.1.32，供应方仍为 0.1.9。0.1.30／0.1.31 本地包保留作故障记录，两者均未公开发布。继续包含 [向导启动修复](installer-startup-031.md)和[卸载重装功能](reinstall-030.md)。Windows 10 1709 实际服务权限、卸载重装及系统重启仍需独立验收。

本机 typecheck、零警告 lint、format:check、test:ci、test:installer-startup、test:install-repair、package:win、test:package 及真实 0.1.29 → 0.1.32 的 test:upgrade 通过；graphify update 已执行。本地包 SHA256：`22ea31d9e108f4e9e79ca76de504514fdb9d60370852a30fa539b24fade02010`。云端重新签名构建，公开资产摘要以 Release 为准。
