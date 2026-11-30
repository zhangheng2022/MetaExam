# 0.1.40 已注册旧安装的覆盖升级

## 现场与原因

虚拟机 0.1.39 安装停止于 `INSTALLATION_SERVICES_ALREADY_EXIST`。只读查询确认三个固定服务均运行于 `C:\Program Files\MetaExam\services`，虚拟账号正确；API 服务 XML 指向 `C:\ProgramData\MetaExam\config.json`，该配置存在，而程序目录的 data 与 installation.json 均不存在。

此前版本仅寻找 app/data，把尚在使用的旧布局误判为全新安装，随后因固定服务已存在而拒绝。不能通过删除服务或重新初始化数据库处理此情况。

## 修复边界

安装器先检查所选程序目录的本地记录；未找到时，仅查询三个固定 Windows 服务。至少一个属于当前目录才开始识别，所有已存在服务必须归属同一目录并使用对应 `NT SERVICE` 身份。逐一解析本目录的服务 XML，校验服务 ID、Node 路径、工作目录及唯一且一致的 METAEXAM_CONFIG。XML 禁用 DTD 和外部实体，并限制大小。

实际配置指向的活动数据位置可以在 ProgramData 或其他独立数据目录。校验记录、版本、配置和服务归属后，沿用原目录升级／修复、备份与维护锁；不搬迁数据库，不初始化新实例，也不改写旧授权。缺失记录仍复用 0.1.39 的验证和记录恢复流程。

这不恢复卸载后的旧数据接管：没有当前服务归属证据时不扫描历史数据位置；uninstalled 记录仍拒绝使用。全新安装始终使用新程序目录的 data。

维护在核对归属和持有操作锁后原子写入 `installation-location.json` v2 活动绑定，仅包含产品与程序／数据路径。管理器读取该绑定以继续连接原有数据；v1 历史重装提示始终忽略。卸载删除程序侧绑定，保留原数据；新装健康完成后写入新绑定。

## 验证范围

新增隔离 PowerShell 库存测试，使用真实发现脚本与 XML 解析，覆盖活动外部数据、缺失记录、无服务不接管、卸载标记、混合路径、异常身份和 DTD。管理器路径测试覆盖 v2 生效、v1 忽略、错误产品／程序目录及程序组件不能充当数据目录。

真实旧载荷升级测试提供 `METAEXAM_TEST_EXTERNAL_DATA=1`，在独立目录验证程序／数据分离布局；不操作开发机产品服务。虚拟机真实升级结果另外记录。

## 本次验证结果

通过 build、typecheck、零警告 lint、format:check、test installer-startup、test install-repair（51 项及独立 PostgreSQL 续初始化）、test desktop、test integration、package:win 与 test package。打包过程另通过 compatibility、installer-result 和 prerequisites 检查。

使用保留的 0.1.39 原始载荷，test upgrade 通过；另以 `METAEXAM_TEST_EXTERNAL_DATA=1` 验证独立数据目录升级、中断续跑、真实 pg_dump 备份、API／Worker 维护门禁及课程／授权／配置／公钥保留，验证 v2 绑定在续升级后保持正确。未停止或更改开发机产品服务。

交付 `MetaExam-Setup-0.1.40-win-x64-internal.exe`，SHA256：`0c454e82a36edc0536e8aff61444b9d977960a4e63a84f54da5dee1df561e806`。保留 0.1.39 安装包及原始载荷基线。

虚拟机已完成服务与 XML 的只读查询；受保护安装记录的读取停在用户 UAC 确认，0.1.40 尚未在该虚拟机完成实际安装、服务启停及系统重启验收。上述隔离测试不代替此项验收。
