# GitHub 检查与 Windows 正式发行

日常开发使用“项目检查”。普通推送执行快速检查，PR 追加 CodeQL，手动设置 `full=true` 执行五组回归。每周一执行安全扫描及缓存维护。分组与触发条件见 [质量检查](code-quality.md)。

## 手动发版

在 Actions 中选择“Windows 发布”，选择 master，点击 **Run workflow**。工作流自动选取真实升级基线，通过全部检查后公开 Windows 正式版。

开始即固定完整源码 SHA，从该提交读取客户和签发器版本。运行中 master 新增提交不影响本次源码。交付内容变化需提升补丁版本并同步项目版本入口；不得覆盖旧 EXE、摘要或安装基线。推送和实际发布必须另有用户针对当前任务的明确授权。

执行顺序：

1. 核验版本、源码、发布草稿／标签归属、旧载荷可用性。
2. 预检完成后，同时调度本次运行的质量、核心和 CodeQL 检查，以及覆盖率与三个完整业务分组。
3. 质量、核心和 CodeQL 通过后，启动签名打包。
4. 签名任务在同一工作区构建一次，顺序打包客户和签发器，运行完整成品组及真实旧载荷升级。
5. 汇总状态和实际结果记录，全部成功后封存 `release-assets` 与 `candidate`。
6. 核验所有资产，上传、重新下载核对 SHA256 后公开正式 Release 并设为 Latest。

发布说明由构建任务一次生成。客户包为已签名安装 EXE，供应方包为内含已签名 EXE 的便携 ZIP，两者均发布 SHA256。下载入口按学校和供应方区分，完整变更链接指向低于当前客户版本的最高已发布版本，包含预发行版。GitHub 正文和附件使用同一份已封存的 `RELEASE-NOTES.md`。

## 真实旧载荷基线

按语义版本倒序查找版本低于本次客户版本的已发布 Release，要求发布清单、原构建 SHA、已结束运行的成功 build/candidate 任务相符，并有唯一未过期 `customer-payload`。选择最高可用版本；没有有效来源则停止。

下载后再次校验实际载荷清单、文件摘要、buildId 和旧版本；元数据预检不能替代内容校验。不改版本号伪造旧包，不从当前源码合成升级基线。历史无格式版本的发布清单仍可用于来源核验；旧清单缺少检查证据不能用于免测。

## 候选验证证据

封存时逐项核对质量、五组回归和成品验证的源码 SHA、检查清单摘要、运行 ID、运行尝试次数及完成标记。JavaScript/TypeScript 与 Actions 的扫描记录分别核验语言、源码 SHA、Git tree 和运行身份。缺项、失败、过期或来自其他运行的证据均阻止封存。需要重新验证时发起一次新的手动运行。

## 失败后重试

若只有最后的上传或公开步骤失败，在原运行选择 **Re-run failed jobs**。该任务下载本次运行已经封存的资产、核对草稿归属和已有文件摘要，再补传缺失文件。成品保留 7 天。已公开版本不可覆盖，新运行遇到同版本草稿会停止。

## 权限、缓存和证据

- 产品检查固定 `windows-2025`，CodeQL 固定 `ubuntu-24.04`；官方 Actions 固定完整 SHA，不顺带升级大版本。
- 默认 `contents: read`；只有最终 publish job 获得 `contents: write`。CodeQL 仅额外获得 `security-events: write`。签名 Secrets 仅限成品构建。
- 只有 build 使用 `windows-signing`；该 Environment 应保持仅 master 可用。Secrets 为 `METAEXAM_SIGNING_PFX_BASE64` 和 `METAEXAM_SIGNING_PFX_PASSWORD`，临时私钥结束即清理，不写 Root/TrustedPublisher。证书指纹在 `installer/signing/signing-certificate.json`。
- 工具下载缓存按 OS、架构、模式和锁文件精确匹配，每次重新核验 SHA256；不缓存数据库、证书、node_modules、编译产物或运行数据。质量任务跳过数据库工具，回归任务独立准备数据库。
- 普通检查取消同分支旧运行；发布串行排队，不取消正在维护候选的运行。不使用 `workflow_run`／`pull_request_target` 执行 PR 源码。
- 每组用普通权限执行器、独立数据库与合成数据，组内串行；保留身份断言、实际完成标记和非零退出码。静默空执行、失败套件、清理失败均阻止封存和发布。
- `ci-*` 结果、白名单失败截图／脱敏任务结果、`candidate` 和发布资产保留 7 天；`customer-payload` 保留 30 天。原始本地配置、数据库、会话、私钥和任意日志不上传。
- Summary 显示逐项耗时、失败套件和候选运行 ID。GitHub artifact 下载提示不能替代项目内摘要验证。

Windows runner 的受限令牌保留原用户身份、移除管理员权限并验证无法读取管理员专属探针；Electron 使用独立非交互桌面。开发机仍只运行普通进程。真实 UAC、ACL、Windows 服务、安装／卸载、证书信任、断电重启及整场容量必须在独立环境验收。

## 验收记录

早期版本的验收记录见 [工作流重设计验收](workflow-redesign-validation.md)。旧发布运行约 10 分 40 秒仅作基线；未运行新云端流水线前不承诺提速比例。冷／热缓存、真实 GitHub 调度、Ubuntu CodeQL、Environment 权限和发布中断后的云端续传需在另行授权后实测。

官方依据：[可复用工作流与 Composite Action](https://docs.github.com/en/actions/concepts/workflows-and-actions/reusing-workflow-configurations)、[安全使用](https://docs.github.com/en/actions/reference/security/secure-use)、[artifact 存储与校验](https://docs.github.com/en/actions/tutorials/store-and-share-data)、[Release CLI](https://cli.github.com/manual/gh_release_create)。
