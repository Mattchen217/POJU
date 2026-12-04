# POJU Prompt Inventory（2026-12-04 · residual combo scrub）

基准起点：`89f0719b`。本轮补清后 HEAD 见交付回执。

## 调用链

### A. DI2 主对话

| 文件路径 | 常量/函数 | 生产调用方 | 消息层 | 用户可见回复？ | 类型 | 决定 | 原因 |
|---|---|---|---|---|---|---|---|
| `lib/llm/prompts/eastern-os-persona.ts` | `EASTERN_OS_PERSONA` | `generateDecisionUnderstandingTurn` / V5·V6 identity | system | 否（人格） | Persona/Mission | **保留** | 唯一人格权威 |
| `lib/poju/decision-intake/understanding-response-model.ts` | `UNDERSTANDING_TASK_PROMPT` | `generateDecisionUnderstandingTurn` | system | 否（任务） | Task/Authority | **保留** | 无正例；narrative≠response |
| `lib/poju/decision-intake/understanding-context-payload.ts` | `buildUnderstandingUserPayload` | Understanding Luna user | user | 否 | Data/Contract | **保留** | 事实与候选注入 |
| `lib/llm/prompts/user-facing-expression-contract.ts` | `buildUserFacingExpressionContractBlock` | Understanding / phase taskBlocks | user | 部分（术语边界） | Authority | **保留** | 非对话人格 |
| `lib/poju/decision-intake/answer-interpretation-model.ts` | `SYSTEM_PROMPT` | Adaptive turn 前 | system | 否 | Schema | **保留** | 内部提取 |

### B. V6 通用对话（默认生产）

| 文件路径 | 常量/函数 | 生产调用方 | 消息层 | 用户可见回复？ | 类型 | 决定 | 原因 |
|---|---|---|---|---|---|---|---|
| `lib/llm/prompts/poju-base-v6.ts` | `buildPojuSystemPromptV6` / `POJU_IDENTITY_V6` | `oriental-prompt-context-v6` | system | 否 | Persona | **保留** | 挂 EASTERN_OS |
| `lib/llm/prompts/poju-base-v6.ts` | `buildPojuUserSideControlPlane` | turn context | user | 否 | Control | **保留** | 机器契约 |
| `lib/llm/phases/oriental-prompt-context-v6.ts` | `buildPhaseTransportInputV6` | phase callers | system+user | 否（拼装） | Process | **保留** | 生产默认 |
| `lib/llm/phases/opening-phase-v6.ts` | `POJU_V6_OPENING_PHASE_RULES` / `buildOpeningTaskBlockV6` / catch-user | `callOpeningPhaseV6` | user task | 间接 | Task | **保留** | 上轮已清固定顺序 |
| `lib/llm/phases/collecting-phase-v6.ts` | `POJU_V6_COLLECTING_PHASE_RULES` | `callCollectingPhaseV6` | user task | 间接 | Task | **重构** | 去「先点透再提问」/强制判断 |
| `lib/llm/phases/collecting-phase-v6.ts` | `buildCollectingCatchUserBlockV6`（text / picked） | `buildCollectingTaskBlockV6` | user task | 间接 | Task | **重构** | picked：业务推进≠强制判断+提问 |
| `lib/llm/phases/collecting-phase-v6.ts` | `buildFirstCollectingInsightDirectiveV6` | taskBlock | user task | 间接 | Task | **重构** | 业务问 focus；观察自主 |
| `lib/llm/phases/collecting-phase-v6.ts` | `buildLastAgendaItemDirectiveV6` + wrap 纠错 | taskBlock / retry | user task | 间接 | Task+CTA | **重构** | 保留 ###+CTA；去 1–3 句接住 |
| `lib/llm/phases/confirmation-phase-v6.ts` | wrap/follow rules + `buildConfirmationTaskBlockV6` | confirmation caller | user task | 间接 | Task+CTA | **保留** | 产品确认流程 |
| `lib/llm/phases/delivery-phase-v6.ts` | post-delivery rules + `buildDeliveryTaskBlockV6` | delivery caller | user task | 间接 | Task | **保留** | |
| `lib/llm/phases/tracking-phase-v6.ts` | `POJU_V6_TRACKING_PHASE_RULES` / `buildTrackingTaskBlockV6` | tracking caller | user task | 间接 | Task | **重构** | 去接住顺序/告别台词/新局正面范例 |

### C. V5 回退（`ENABLE_POJU_V6=false`）

| 文件路径 | 常量/函数 | 生产调用方 | 消息层 | 用户可见回复？ | 类型 | 决定 | 原因 |
|---|---|---|---|---|---|---|---|
| `lib/llm/prompts/poju-base.ts` | `POJU_IDENTITY` | `buildPojuChatCoreSections` | system | 否 | Persona | **合并** | = EASTERN_OS + 最小补充 |
| `lib/llm/prompts/poju-base.ts` | `POJU_STATEMACHINE_NODES` | `buildPojuChatCoreSections` → V5 system | system | 间接 | Process | **重构** | 状态义务≠固定回复组合 |
| `lib/llm/phases/oriental-prompt-context.ts` | `buildPojuSystemPrompt` / `buildPhaseTransportInput` | V5 phase callers | system+user | 否（拼装） | Process | **保留** | |
| `lib/llm/phases/collecting-phase.ts` | `buildCollectingTaskBlock` / first-insight | V5 collecting | user task | 间接 | Task | **重构** | 同步去先洞见再提问 |
| `lib/llm/phases/tracking-phase.ts` | `buildTrackingTaskBlock` | V5 tracking | user task | 间接 | Task | **重构** | 与 V6 同清；已导出供审计直调 |
| V5 opening/confirmation/delivery | task builders | V5 callers | user | 间接 | Task | **保留** | 无新增正例台词 |

### D. 报告 decision-report-v2（按页拆列）

| 文件路径 | 常量/函数 | 生产调用方 | 消息层 | 用户可见？ | 类型 | 决定 | 原因 |
|---|---|---|---|---|---|---|---|
| `.../system-prompt.ts` | `DECISION_REPORT_V2_SYSTEM_PROMPT` | page builders | system | 报告正文 | Report | **保留** | 无聊天正例 |
| `page01/prompt.ts` | `FACE01_TASK_PROMPT` / `buildFace01PromptPair` | page01 generate | system/user | 报告 | Report | **保留** | |
| `page02/prompt.ts` | `FACE02_TASK_PROMPT` / `buildFace02PromptPair` | page02 generate | system/user | 报告 | Report | **保留** | 测：带真实 architecture bundle |
| `page02/architecture/{sections,content-specs,tasks,prompt-templates}.ts` | section/spec/task/bundle | `buildPage02ArchitecturePromptBundle` → Face02 | system | 报告 | Report | **保留** | 已纳入扫描 |
| `page03..08/prompt.ts` | `FACE*_TASK_PROMPT` / builders | page generate | system/user | 报告 | Report | **保留** | 源扫描 |
| `page*/architecture/prompt-templates.ts` + `content-specs.ts` + `sections.ts` + `tasks.ts` | architecture SSOT | page generate | system | 报告 | Report | **保留** | 全量文件扫描 |

### E. 共享 / 死代码

| 文件 | 调用方 | 决定 | 原因 |
|---|---|---|---|
| `plainspeak-voice.ts` | base-analysis / legacy products | **不改** | 非 POJU 对话链 |
| `oriental-counselor-base.ts` | stitch/helpers | **保留 helpers** | 不全量删 |
| `legacy-poju-prompt.ts` | 无 runtime | **已删除** | 死代码 |

## 本轮删除的残留类别

- V5 NODES：强制「承接+一两句结构张力」；每轮必出结构判断；「结论+议程第一问」固定组合；collecting 首轮「先点透再提问」
- V6 Collecting：静态首轮/动态 first-insight 固定洞见→提问；picked 分支「判断+提问」；末项开篇 1–3 句接住/织判断；纠错重写同款
- V6/V5 Tracking：进展「先接住→肯定/校准→微调」顺序；可照抄告别台词；新局正面回复范例（「这是另一个值得专门破的局…」）

## 测试

- `scripts/test-di2-prompt-production-builders-no-samples.ts`
  - 真实调用 V6/V5 transport + taskBlock（含 V5 `buildTrackingTaskBlock`）
  - **picked 路径**：assistant `options` + 用户点选原文 → 进入硬事实分支
  - Face02：`buildPage02ArchitecturePromptBundle` 实装进 `buildFace02PromptPair`
  - 报告扫描：`prompt.ts` / `prompt-templates.ts` / `content-specs.ts` / `sections.ts` / `tasks.ts`
  - BANS 覆盖 Tracking 新局正面范例句
- 真实多轮 GPT：**未执行**，不标体验 PASS。
