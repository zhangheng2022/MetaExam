---
version: alpha
name: MetaExam
description: 元考局域网考试系统的界面设计语言，适用于考生、教师、管理员以及 Windows 桌面维护人员。
colors:
  primary: '#1677ff'
  success: '#52c41a'
  warning: '#faad14'
  error: '#ff4d4f'
  info: '#1677ff'
  layout: '#f5f5f5'
  surface: '#ffffff'
  text: 'rgba(0, 0, 0, 0.88)'
  text-secondary: 'rgba(0, 0, 0, 0.65)'
  divider: '#f0f0f0'
typography:
  page-title:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: 24px
    fontWeight: '600'
    lineHeight: 32px
  question:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: 16px
    lineHeight: 24px
  body:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: 14px
    lineHeight: 22px
  caption:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: 12px
    lineHeight: 20px
rounded:
  tag: 4px
  control: 6px
  panel: 8px
spacing:
  unit: 4px
  related: 8px
  group: 16px
  page: 24px
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '{colors.surface}'
    typography: '{typography.body}'
    rounded: '{rounded.control}'
    height: 32px
  card:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text}'
    rounded: '{rounded.panel}'
  tag:
    typography: '{typography.caption}'
    rounded: '{rounded.tag}'
---

# 元考 MetaExam 界面设计规范

元考采用 Ant Design 6.7.2 默认浅色主题。设计一页之前，先确定使用者、正在处理的对象和下一步操作。例如，同一场考试，教师首先要看待评人数，考生首先要看剩余时间和答案是否保存。颜色、组件和排版沿用同一套语言，页面的阅读顺序随任务调整。[Ant Design 官方指南](https://ant.design/docs/react/design-md-cn/) · [官方设计语言原文](https://ant.design/design.md)

## 视觉基础

| 要素       | 在元考中的用法                                                                                                                                                                           |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 品牌       | 登录、导航和两个桌面应用复用 `ProductBrand`。蓝色书页与勾形图案旁保留真实文本“元考 / MetaExam”。图案作为装饰，读屏只读一次名称。字体和图标随应用离线使用。                               |
| 主色       | 默认蓝用于当前选中项、链接和主要操作。悬停、按下和聚焦使用主题派生色。同一操作组只突出一个决定，例如“保存评分”，刷新、取消和返回使用次要按钮。                                           |
| 状态色     | 成功、警告、错误和信息分别取 `colorSuccess`、`colorWarning`、`colorError` 和 `colorInfo`。Tag 或 Badge 旁写出“已保存”“待评分”等状态；需要用户处理的问题用 Alert 说明原因和可执行的操作。 |
| 表面与层次 | 页面使用 `colorBgLayout`，表单、表格和面板使用 `colorBgContainer`。优先用留白、标题和 `colorBorderSecondary` 区分相邻内容。浮层沿用组件阴影与遮罩，普通卡片保持平面。                    |
| 字体       | 正文与表单标签 14px，题干 16px，常规页标题 24px。次要说明用 `colorTextSecondary`；时间戳、标签可用 12px。得分、倒计时和错误原因在正文层级呈现。                                          |
| 尺寸       | 以 4px 为间距单位。图标与文字、同组按钮常用 8px，表单项与内容组常用 16px，页面内边距通常为 24px。常规控件高 32px，控件、卡片、标签圆角分别为 6、8、4px；特殊窗口密度在局部配置。         |

文件头的数值供设计工具读取。实现时通过 `MetaExamProvider` 继承中文语言包、系统字体和关闭动效的共享主题。Web 专用密度在 `WebSurface` 的 `ConfigProvider.theme.components` 设置；自定义布局从 `theme.useToken()` 或共享样式已有的 `--mx-*` 变量取值。焦点、禁用、加载和校验状态优先交给组件处理。[共享主题](packages/ui/src/index.tsx) · [Web 主题与导航](packages/ui/src/business.tsx) · [共享样式](packages/ui/src/styles.css)

## 页面结构与组件选择

- **登录与导航。** 登录页居中排列品牌和最大宽度 432px 的表单，页脚保留“局域网访问 · 数据本地保存”。登录后默认进入工作台，任务按角色分组，每组最多展示五项并提供“查看全部”。业务页采用 224px 浅色侧栏与 64px 顶栏，窄屏通过 Drawer 打开导航。独立运行概览保留深色导航。菜单按权限生成，强制改密期间只保留账号安全入口。
- **列表与详情。** 页首放对象名称与页面操作，随后依次放筛选、结果表格与分页。筛选区允许换行，长表仅在表格容器横向滚动。从详情返回时恢复来源筛选和页码。单条记录属性用 Descriptions，多条可比较记录用 Table，数量汇总用 Statistic 并注明统计范围。
- **编辑与确认。** 在列表上下文中编辑使用 Drawer，底部取消在前、保存在后。Modal 用于一次决策，标题和确认按钮写明动作，例如“发布成绩”。正文列出对象、影响范围及能否撤回；删除、放弃修改等操作默认聚焦安全选项。提交期间防止重复执行。
- **字段与文案。** Form.Item 始终保留中文标签；输入提示给出格式、搜索对象或可选值，字段下方保留填写后仍需看到的要求。日期时间标明北京时间，账号密码提示使用项目的 6～128 字符规则。错误贴近字段，页标题直接说明用途。仅呈现已实现且当前身份可用的操作。
- **加载与结果。** 首次加载用 Skeleton 或加载状态，成功返回空集才展示 Empty。读取失败显示错误与重试，无权限单独提示。成绩和名单读取失败时收起旧结果；运行概览允许保留上次成功快照，同时标明时间和过时状态。写入失败保留输入，版本冲突时由用户明确选择重新读取。

## 考试业务中的关键决定

### 题库、导入与组卷

题目编辑按题型展示选项或空位，切换题型涉及清空答案时先确认。填空题同时显示题干空位数与答案数。版本预览并列标明所选版本和当前版本；冻结试卷保持只读，修改从“复制为新草稿”开始。[题库与题目](docs/m2-questions.md) · [组卷与冻结](docs/m2-papers.md)

导入以“上传 → 预检 → 显式确认 → 结果”为顺序。题库报告在同一抽屉内由列表进入详情，用原始行号、单元格和原因定位错误，返回保留页码；失败或过期时给出下一步。账号导入报告隐藏密码。删除导入记录前说明对已导入题目的影响。回收站、归档、停用与永久删除各使用对应动作名称。[题库导入](docs/m2-imports.md) · [账号管理](docs/m1-management.md) · [记录生命周期](docs/management-lifecycle.md)

组卷时根据草稿状态依次突出选题、保存、冻结。需要先保存的连续操作写成“保存并…”。批量调整分值只作用于当前选中项；离开有未保存修改的草稿时确认。发布考试前展示冻结试卷、时间与名单人数；空名单时说明补充学生和刷新名单的步骤。考中状态注明最近成功读取时间，全场人数与筛选后的名单分别标注。[考试安排与发布](docs/m2-exams.md)

### 考生作答

考试名称、剩余时间和当前保存状态位于题目上方。一次显示一道题，单选和判断用 Radio，多选用 Checkbox，填空用带标签的 Input，简答用 TextArea。宽屏右侧为 272px 答题卡；宽度不超过 1100px 时优先显示题目，通过 Drawer 选择题号。操作跟随题目，输入区完整可见。

题号按钮支持键盘操作，当前题号带有当前项标识，已答用勾号与文字，“待检查”独立标记。保存中、已保存、失败待重试分别显示；收到服务器确认后才更新已保存和待检查状态。清空非空答案先确认并默认保留答案。换题和交卷先处理保存，离页保护覆盖返回、刷新和关闭；冲突时提示重新读取的后果。交卷检查列出未答及待检查题号，默认继续检查，提交后展示收卷回执。[答题会话](docs/m2-attempts.md)

### 教师阅卷与成绩

待评答卷打开后定位未评人工题。桌面并列参考内容和作答评分，窄屏先读考生答案；保存评分位于抽屉底部。零分、待评和缺考分别呈现。切题、刷新或关闭时保护未保存评分，发布前说明成绩不可撤回，发布后转为只读。学生成绩页仅呈现本人可见的得分和公开评语。[阅卷与成绩](docs/m2-grading.md)

统计页用 Tabs 区分概览、名单和题目分析。筛选条件与当前分区写入 URL，标明全场统计的口径。缺考显示“—”，实考零分显示“0”；无人实考时均分和合格率显示“—”。导出前说明全部匹配记录数和合格比例；筛选尚未应用或读取失败时禁用导出。[成绩统计与导出](docs/m2-reports.md)

## 桌面应用

**客户管理器。** 默认窗口 760 × 560，最小 380 × 480，并受可用工作区限制。总览突出“打开考试系统”；服务状态和软件授权并排，窄窗改为单列。仅在确认尚未初始化时呈现首次设置。当前客户授权门禁暂停，已取得状态时显示“全部功能已开放”，隐藏授权维护入口；断连时显示“无法获取”。关闭窗口进入托盘，页脚说明服务继续运行。[本地管理器](docs/local-manager.md) · [客户授权策略](docs/m3-license-manager.md)

服务控制、连接信息、备份恢复和故障诊断默认折叠。停止、重启及恢复前说明影响并确认。密码默认掩码，显示 60 秒后、折叠或隐藏窗口时清除。维护中显示当前阶段并锁定重复操作；分别反馈完整成功、数据操作成功但服务恢复失败、维护中断。诊断标记快照时间，错误反馈仅展示脱敏信息。[服务控制](docs/manager-services-024.md) · [备份恢复](docs/m3-backup.md) · [诊断](docs/m3-diagnostics.md)

**供应方签发器。** 主导航为“签发授权、签发记录、设置”。签发页依次读取申请、关联客户、填写人数和期限，再核对一次摘要。没有启用密钥时给出创建或导入入口。结果明确区分“授权已签发并保存”和“已签发，尚未保存”；后者允许重试导出已有记录。离开或锁定时按流程清除敏感输入。窄窗优先保留表单和操作按钮，历史表格内部滚动。[供应方签发器](docs/provider-issuer.md)

## 交互验收

- 用键盘从导航进入表单、选择选项、提交或取消，再回到触发位置。保留按钮和链接的可见焦点；输入控件沿用原生组件焦点反馈。读屏可以从标签和文字识别字段、当前题号和保存结果，倒计时避免逐秒播报。
- 将业务页面缩到窄屏，在桌面最小窗口与放大内容下检查长姓名、长题干、错误信息和抽屉底部操作。内容允许换行，页面本身无需横向滚动。
- 对照同一页面的首次加载、空结果、失败重试、无权限与提交中状态，检查每个主按钮是否对应真实可执行的下一步。涉及答卷或成绩时，额外核对失败后输入仍在、未确认结果没有提前显示。
- 新页面优先复用 `@metaexam/ui`。引入组件或调整局部 Token 前，通过项目锁定的 CLI 核对当前版本，然后更新受影响的页面约定。

```powershell
./tools/run.ps1 exec antd design.md --lang zh --format json
./tools/run.ps1 exec antd info Drawer --version 6.7.2 --format json
```
