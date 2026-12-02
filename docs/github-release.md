# GitHub 检查与 Windows 预发行

检查与发布使用三个入口：项目检查、CodeQL 质量与安全、Windows 预发行。公共检查使用可复用工作流，工具准备使用 Composite Action。当前手册替代早期必填版本号和固定基线输入的操作方式；历史运行记录仍只证明当时批次。

## 日常检查

PR、master 推送和手动运行并行执行质量六步骤、核心回归与覆盖率；手动“项目检查”设置 `full=true`，追加出题组卷、阅卷统计和本地维护三组。CodeQL 保留 PR、master 推送、每周一 UTC 02:23 和手动入口。分组、证据和权限见 [质量检查](code-quality.md)。

## 手动发版

仅从本仓库 master 运行“Windows 预发行”。输入只有：

| 输入              | 用法                                                                                          |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `mode`            | 默认 `validate` 只验证并保留候选；`publish` 生成两种包并公开 Pre-release；`resume` 续发原候选 |
| `baseline_run_id` | 可选，指定真实旧客户载荷运行；错误或过期直接失败                                              |
| `resume_run_id`   | 仅 `resume` 必填，原始候选构建的运行 ID                                                       |

开始即固定完整源码 SHA，从该提交读取客户和签发器版本。运行中 master 新增提交不影响本次源码。交付内容变化需提升补丁版本并同步项目版本入口；不得覆盖旧 EXE、摘要或安装基线。推送和实际发布必须另有用户针对当前任务的明确授权。

执行顺序：

1. 核验版本、源码、发布草稿／标签归属、旧载荷可用性及可复用检查。
2. 预检完成后，同时调度缺少可信结果的质量、核心和 CodeQL 检查，以及覆盖率与三个完整业务分组。
3. 质量、核心和 CodeQL 通过或确认可复用后，启动签名打包；续发布在该阶段验证原成品。
4. 签名任务在同一工作区构建一次，顺序打包客户和签发器，运行完整成品组及真实旧载荷升级。
5. 汇总状态和实际结果记录，全部成功后封存 `release-assets` 与 `candidate`。
6. `validate` 到此结束，不创建标签或 Release；`publish` 核验所有资产，上传、重新下载核对 SHA256 后公开 Pre-release，保持 `latest=false`。

验证模式允许检查已发布版本的源码，但这些同版本候选不能覆盖已发布版本。发布模式遇到已有草稿要求续发布；遇到公开版本立即停止。

## 真实旧载荷基线

未指定运行 ID 时，按语义版本倒序查找版本低于本次客户版本的已发布 Release，要求发布清单、原构建 SHA、已结束运行的成功 build/candidate 任务相符，并有唯一未过期 `customer-payload`。选择最高可用版本；没有有效来源则停止。

下载后再次校验实际载荷清单、文件摘要、buildId 和旧版本；元数据预检不能替代内容校验。不改版本号伪造旧包，不从当前源码合成升级基线。历史无格式版本的发布清单仍可用于来源核验；旧清单缺少检查证据不能用于免测。

## 可信检查复用

分别判断质量、核心和 CodeQL。仅接受本仓库 master 的 push／手动运行、相同完整源码 SHA、预期工作流路径和全部必需任务成功。使用同类最新匹配运行，最新失败、取消或未完成时不回退更早成功。

质量和核心结果为显式 `format: 2`：记录源码、运行／重跑次数、检查清单 SHA256、逐项耗时、退出码与真实完成标记。CodeQL 两种语言各自记录源码 Git tree、运行身份、扫描结果和耗时；Git tree 固定全部检查配置，扫描完成不代表没有安全告警。记录超过 7 天、缺失、来源不符或摘要不符均重新执行。候选封存前再次检查复用运行没有被重跑或新运行取代。

跨运行只复用检查结论，不复用编译产物、构建摘要或签名环境。旧流水线没有新版证据时重新执行。续发布使用当前验证器覆盖原源码的 CI 支撑文件，完整重新验证原业务源码和原成品，不复用缺失的历史证据。

## 失败后的续发布

使用原始候选构建运行 ID，不能填写另一次续发布运行 ID。原运行必须有成功 build；新版还要求 candidate 成功，避免绕过失败的完整回归。已封存候选可来自 validate 或发布中断的运行。资产超过 7 天或旧载荷过期后停止，不能重新构建冒充原字节。

`resume` 下载原 `release-assets` 和 `customer-payload`，校验源码、版本、基线、资产摘要和载荷摘要。重编译原源码只供测试，客户载荷取自原归档，签发器从原签名 EXE 展开；成品签名验证只读取固定指纹的公开 CER，不使用 Secrets、不导入信任根、不重新签名或构建安装包。

补传前先下载并核对全部已有草稿资产。任何字节不一致、未知／重复资产、错误标签或已公开版本都停止；只上传缺失资产，不使用覆盖参数。上传后再次下载核对，发布前复核草稿及标签归属。原发布说明和清单也保持字节不变，新的验证证据另放 `candidate`。

## 权限、缓存和证据

- 产品检查固定 `windows-2025`，CodeQL 固定 `ubuntu-24.04`；官方 Actions 固定完整 SHA，不顺带升级大版本。
- 默认 `contents: read`；只有最终 publish job 获得 `contents: write`。CodeQL 仅额外获得 `security-events: write`。普通回归和续发布不访问签名 Secrets。
- 只有 build 使用 `windows-signing`；该 Environment 应保持仅 master 可用。Secrets 为 `METAEXAM_SIGNING_PFX_BASE64` 和 `METAEXAM_SIGNING_PFX_PASSWORD`，临时私钥结束即清理，不写 Root/TrustedPublisher。证书指纹在 `installer/signing/signing-certificate.json`。
- 工具下载缓存按 OS、架构、模式和锁文件精确匹配，每次重新核验 SHA256；不缓存数据库、证书、node_modules、编译产物或运行数据。质量任务跳过数据库工具，回归任务独立准备数据库。
- 普通检查取消同分支旧运行；发布串行排队，不取消正在维护候选的运行。不使用 `workflow_run`／`pull_request_target` 执行 PR 源码。
- 每组用普通权限执行器、独立数据库与合成数据，组内串行；保留身份断言、实际完成标记和非零退出码。静默空执行、失败套件、清理失败均阻止封存和发布。
- `ci-*` 结果、白名单失败截图／脱敏任务结果、`candidate` 和发布资产保留 7 天；`customer-payload` 保留 30 天。原始本地配置、数据库、会话、私钥和任意日志不上传。
- Summary 显示本次执行／复用来源、逐项耗时、失败套件和候选运行 ID。GitHub artifact 下载提示不能替代项目内摘要验证。

Windows runner 的受限令牌保留原用户身份、移除管理员权限并验证无法读取管理员专属探针；Electron 使用独立非交互桌面。开发机仍只运行普通进程。真实 UAC、ACL、Windows 服务、安装／卸载、证书信任、断电重启及整场容量必须在独立环境验收。

## 验收记录

本轮实现和本地验证见 [工作流重设计验收](workflow-redesign-validation.md)。旧发布运行约 10 分 40 秒仅作基线；未运行新云端流水线前不承诺提速比例。冷／热缓存、真实 GitHub 调度、Ubuntu CodeQL、Environment 权限和发布中断后的云端续传需在另行授权后实测。

官方依据：[可复用工作流与 Composite Action](https://docs.github.com/en/actions/concepts/workflows-and-actions/reusing-workflow-configurations)、[安全使用](https://docs.github.com/en/actions/reference/security/secure-use)、[artifact 存储与校验](https://docs.github.com/en/actions/tutorials/store-and-share-data)、[Release CLI](https://cli.github.com/manual/gh_release_create)。
