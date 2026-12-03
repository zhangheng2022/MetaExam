# 供应方永久激活码签发器

签发器 0.1.28 起可在 Windows 资源管理器中右键 ZIP，选择“全部解压”。打开解压后的文件夹，把供应方保管的 signing-key.json 放在 MetaExam.Issuer.exe 同目录。启动、粘贴服务器机器码、点击“生成激活码”，复制给客户。机器码和激活码仅保留在窗口内存。相同机器码与密钥可重复生成原码。无口令和台账，整个配好密钥的文件夹可复制到其他 Windows x64 电脑；取得私钥即可签发，请单独备份并保管。客户包仅分发公钥。

首次准备正式密钥时，在供应方离线工作站使用项目锁定的工具链执行下列命令。参数是尚不存在的目录。保存私钥，核对生成的公钥指纹，将 production-trust.json 放到 installer/packaging/production-trust.json。只提交公钥清单。以后升级沿用同一密钥，更新清单的目标客户版本。程序签名使用独立的 Authenticode 证书。

```powershell
./tools/run.ps1 exec node provider/prepare-key.mjs D:\MetaExam-Private
```

开发通过 dev:issuer 启动，开发签名子进程从签发器的用户资料目录读取临时测试私钥。package:issuer 生成包含已签名 EXE 的便携 ZIP 和 SHA256 文件；通用包内不带私钥。早期签发器的用户目录和历史台账保留。
