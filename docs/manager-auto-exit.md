# 0.1.27：升级自动退出管理器

升级与未完成安装修复不再仅因管理器仍在托盘中运行而报 `UPGRADE_CLOSE_MANAGER`。安装器在核对安装归属、服务身份并取得安装操作锁后，向本安装的 `manager/MetaExam.Manager.exe` 发送 Windows Restart Manager 正常退出请求，等待实际退出，再继续原有备份、停服和文件切换流程。

只注册精确匹配安装路径的主进程 PID 与创建时间，不注册文件、服务名或其他安装的进程。仅处理当前 Windows 会话；权限不足、其他会话、拒绝退出或等待超时均返回 `MANAGER_EXIT_UNAVAILABLE`，保留数据与维护记录。不使用强制关闭标志、taskkill 或进程树强杀，不自动重启管理器。关闭管理器本身不停止 API、Worker 或 PostgreSQL。

新版管理器对 `query-session-end` 的 `close-app` 请求执行维护与原生对话框保护；普通系统关机／注销沿用既有行为。旧版本已有正常结束会话的处理，因此不要求先更新旧管理器才能自动退出。安装器会短暂等待状态查询子进程结束；如仍有其他维护子进程，拒绝关闭。备份、恢复、服务控制等已有安装操作锁继续阻止并发升级。旧版尚无新版窗口忙碌查询保护，跨用户会话、实际提升权限及旧版原生对话框行为仍需独立环境验收。

不能退出时，等待操作完成，必要时从托盘退出后重新运行同一个原始 EXE；不删除维护标记、不改用旧版本。已进入中断续升级的记录要求相同 buildId，不应擅自换新包；只有预检阶段因旧版管理器未退出而失败且未建立 pending 的场景，才可开始新的升级。

实现依据：[Windows 应用退出协议](https://learn.microsoft.com/en-us/windows/win32/rstmgr/guidelines-for-applications)、[精确进程注册](https://learn.microsoft.com/en-us/windows/win32/api/restartmanager/nf-restartmanager-rmregisterresources)、[非强制关闭](https://learn.microsoft.com/en-us/windows/win32/api/restartmanager/nf-restartmanager-rmshutdown)。Electron 的事件和理由类型按项目锁定的 45.5.0 声明核对。

`test:manager-exit` 使用真实 Electron 与 Windows Restart Manager，验证维护／对话框拒绝、维护子进程保护、托盘隐藏状态正常退出、其他普通进程存活及重复调用。`--packaged` 使用成品原始 app.asar 的普通权限宿主，保留实际 EXE 权限清单与字节一致性验证；已用旧 0.1.26 载荷验证隐藏状态自动退出。成品测试同时要求三个退出辅助文件进入安装包。测试只操作临时测试管理器，不安装、启停或强杀开发机 Windows 服务。

本机通过 typecheck、零警告 lint、format:check、test:ui、test:desktop、test:manager-exit、test:install-repair（52 项及实际 PostgreSQL 续初始化）、package:win、test:package，以及真实 0.1.26→0.1.27 载荷的 test:upgrade（含启动失败续跑和数据保留）。打包包含兼容性及实际 Inno 失败退出码检查。旧 0.1.26 载荷副本完整校验通过，原 EXE 保留。

本地签名包为 `artifacts/MetaExam-Setup-0.1.27-win-x64-internal.exe`，SHA256：`85e061e8b0baff430bd2053ffe62507fce17842968f81c44cde3026447c3509d`。本批未推送或发布；实际提升权限安装、跨用户会话和系统服务回归另在独立环境验收。

发布准备时补充 Windows 8.3 TEMP 回归：CIM 返回完整进程路径，而临时测试安装最初沿用了短路径，导致测试误判没有管理器。仅将测试目录和清理边界规范化为本机完整路径，退出拒绝及精确安装断言保持不变，交付程序未修改；显式短路径 TEMP 下全套自动退出与成品宿主测试通过。首轮发布任务 `46351529606` 在资产发布前主动取消，修复后重新执行。
