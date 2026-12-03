# 安装与打包目录

根目录只保留客户构建入口 `build.mjs`；日常使用 `./tools/run.ps1 package:win`，供应方入口为 `provider/build.mjs`，交付包含已签名 EXE 的便携 ZIP。

| 目录      | 职责                                                       |
| --------- | ---------------------------------------------------------- |
| inno      | 客户／供应方 Inno 主脚本及共用系统、依赖、路径、结果检查   |
| runtime   | 安装、升级、修复、卸载、服务控制、维护锁与数据库初始化模块 |
| signing   | Authenticode 签名脚本、校验辅助代码及公开证书指纹          |
| packaging | 构建时授权信任配置校验、测试公钥和管理器执行权限清单检查   |

`runtime` 在源码中集中管理，客户包中仍按固定白名单复制到 `maintenance`，保留原文件名与同级相对导入。该路径被服务配置、旧包升级和卸载记录使用，不能跟随源码分组随意改变。`upgrade.mjs` 的上级目录指的是部署后的载荷根目录，不是开发仓库根目录。

`inno` 中的相对图标、载荷和输出目录以主脚本的位置解析；两个产品共享同目录的检查脚本。`signing` 不包含私钥、证书密码或私密证书备份。

客户 0.1.33／供应方 0.1.10 用于本次目录整理后的本地打包回归，旧 EXE 和真实旧载荷保留。目录调整不改变数据库 V10、安装数据位置或服务行为；实际 Windows 服务及重启仍在独立环境验收，不在开发机安装服务。

调整本目录后，按影响执行 `test ci`、`test install-repair`、`test upgrade`、`package:win`、`test package`；供应方 Inno／签名路径变化还需 `package:issuer` 和 `test issuer:package`。测试入口见[命令说明](../docs/commands.md)。

## 本次本地验证（2026-11-30）

已通过 typecheck、零警告 lint、format:check、单元测试、`test ci`、`test integration`、`test install-repair`、`test backup`；两种安装包构建及 `test package`、`test issuer:package` 通过。客户构建包含系统兼容、后置失败退出码、向导启动和依赖安装检查。

原始 0.1.32 载荷在重打包前完整复制并校验，`test upgrade` 使用该真实基线验证 0.1.32 → 0.1.33，包括启动失败续跑与数据保留。`test dev --startup-only` 独占执行，验证新路径下 API／Worker／Vite／Electron 启动及关闭窗口后后台继续运行；本次未重跑修改源码的完整热更新探针。

本次只生成本地包，未推送或发布。未在开发机注册 Windows 服务；真实 UAC、服务权限、安装卸载和系统重启仍需独立环境回归。
