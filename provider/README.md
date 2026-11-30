# 供应方测试签发工具

日常签发现在使用独立桌面工具：根目录执行 `./tools/run.ps1 dev:issuer`，使用说明及交付范围见 [供应方签发器](../docs/provider-issuer.md)。`build.mjs` 仅负责独立供应方安装包；原脚本继续保留为内部测试工具，不升级为正式签发入口。

`test-license.mjs` 仅用于内部测试密钥生成和离线授权签发。以下命令在仓库根目录执行，先构建共享包，再使用项目 Node：

```powershell
./tools/run.ps1 build
# 只在尚无测试密钥时执行；不替换现有客户信任的密钥
./.tools/node/node.exe provider/test-license.mjs keygen .local/provider
# 申请文件离线送到供应方；序号须高于该实例的历史水位
$env:LICENSE_SEQUENCE = '1'
./.tools/node/node.exe provider/test-license.mjs sign .local/provider request.mreq issued.mlic
```

`1` 仅为全新实例示例。使用已有实例时填写其实际后续序号，不能降低或清空授权水位。生成的公钥必须与测试客户信任配置一致；不要用临时密钥替换已安装客户的公钥。自动化测试使用独立测试库，不更改开发账号或授权。

临时密钥写入忽略提交的 `.local/provider`；私钥只保留在供应方开发机，不进入 Git、客户包或授权申请。客户应用只需要可信公钥，并通过 Node.js crypto 在本地验签。Windows 打包按文件白名单复制产物，额外扫描私钥及签发工具；本目录不参与客户应用构建。

本工具及临时公钥不是正式发布密钥治理方案。
