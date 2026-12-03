# 元考 / MetaExam

MetaExam 是面向局域网的考试系统。管理员维护账号和教学组织，教师管理题库、组卷、发布考试和阅卷，学生在浏览器中答题、查分。Windows 管理器用于初始化和运维，供应方使用独立签发器。

项目使用 Node.js 24、NestJS/Fastify、React/Vite、Ant Design、Electron 和 PostgreSQL。数据库结构为 V14。服务器永久离线激活后可发布考试并接受首次入场，已入场学生可继续作答。账号权限、考试时间、名单和答卷保护仍生效。详见[客户授权规则](docs/m3-license-manager.md)。

## 快速启动

在仓库根目录打开 PowerShell。首次运行 `bootstrap.ps1` 准备项目锁定的工具链和依赖，已有环境可从构建开始。

```powershell
./tools/bootstrap.ps1
./tools/run.ps1 build
./tools/run.ps1 db:start
./tools/run.ps1 db:migrate
./tools/run.ps1 dev
```

打开[开发环境登录页](http://127.0.0.1:5173/login)。首次管理员需在提升权限的 Electron 管理器中创建，步骤见[初始化与登录](docs/m1-acceptance.md)。开发配置默认位于 `.local/config.json`。按 Ctrl+C 结束本次开发进程，数据库可用 `./tools/run.ps1 db:stop` 单独停止。

## 常用命令

在仓库根目录执行 `./tools/run.ps1 <命令>`。

| 命令                                     | 用途                                        |
| ---------------------------------------- | ------------------------------------------- |
| `dev` / `dev:web`                        | 启动 API、Worker 和 Web，前者同时打开管理器 |
| `dev:issuer`                             | 启动供应方签发器                            |
| `build` / `typecheck`                    | 构建工作区或执行类型检查                    |
| `lint --max-warnings 0` / `format:check` | 检查代码与格式                              |
| `test --list` / `test <名称>`            | 查看或运行专项测试                          |

## 操作手册

- 开发与验证：[开发指引](AGENTS.md)、[命令说明](docs/commands.md)、[测试架构](docs/testing.md)。
- 客户部署：[安装维护](docs/installation.md)、[局域网 HTTP](docs/http-network.md)、[本地管理器](docs/local-manager.md)、[备份与恢复](docs/m3-backup.md)。
- 供应方交付：[签发器操作](docs/provider-issuer.md)、[离线打包](installer/README.md)、[代码签名](docs/code-signing.md)、[GitHub 发布](docs/github-release.md)。
- 考试业务手册和历次交付记录见[完整文档导航](docs/README.md)。
