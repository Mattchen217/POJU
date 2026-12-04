# POJU Prompt Inventory（2026-12-04 · targeted residual cleanup）

基准起点：`cf17cc19`。本轮补清后 HEAD 见交付回执。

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
| `lib/llm/phases/opening-phase-v6.ts` | `POJU_V6_OPENING_PHASE_RULES` / `buildOpeningTaskBlockV6` / catch-user | `callOpeningPhaseV6` | user task | 间接 | Task | **重构** | 删固定顺序/重复字 |
| `lib/llm/phases/collecting-phase-v6.ts` | `POJU_V6_COLLECTING_PHASE_RULES` / `buildCollectingTaskBlockV6` / `buildCollectingCatchUserBlockV6` / first-insight | `callCollectingPhaseV6` | user task | 间接 | Task | **重构** | 删固定顺序/句数 |
| `lib/llm/phases/confirmation-phase-v6.ts` | wrap/follow rules + taskBlock | confirmation caller | user task | 间接 | Task+CTA | **保留** | 无新正例 |
| `lib/llm/phases/delivery-phase-v6.ts` | post-delivery rules | delivery caller | user task | 间接 | Task | **保留** | |
| `lib/llm/phases/tracking-phase-v6.ts` | tracking rules | tracking caller | user task | 间接 | Task | **重构** | 删固定欢迎台词 |

### C. V5 回退（`ENABLE_POJU_V6=false`）

| 文件路径 | 常量/函数 | 生产调用方 | 消息层 | 用户可见回复？ | 类型 | 决定 | 原因 |
|---|---|---|---|---|---|---|---|
| `lib/llm/prompts/poju-base.ts` | `POJU_IDENTITY` | `buildPojuChatCoreSections` | system | 否 | Persona | **合并** | = EASTERN_OS + 最小补充 |
| `lib/llm/prompts/poju-base.ts` | `POJU_STATEMACHINE_NODES` | `buildPojuChatCoreSections` → V5 system | system | 间接 | Process | **重构** | 删正例/步骤模板/句数 |
| `lib/llm/phases/oriental-prompt-context.ts` | `buildPojuSystemPrompt` / `buildPhaseTransportInput` | V5 phase callers | system+user | 否（拼装） | Process | **保留** | |
| `lib/llm/phases/collecting-phase.ts` | `buildCollectingTaskBlock` / first-insight | V5 collecting | user task | 间接 | Task | **重构** | 删 2–4 句固定长度 |
| V5 opening/confirmation/delivery/tracking | task builders | V5 callers | user | 间接 | Task | **保留** | 无独立正例台词 |

### D. 报告 decision-report-v2

| 文件路径 | 常量/函数 | 生产调用方 | 消息层 | 用户可见？ | 类型 | 决定 | 原因 |
|---|---|---|---|---|---|---|---|
| `.../system-prompt.ts` | `DECISION_REPORT_V2_SYSTEM_PROMPT` | page builders | system | 报告正文 | Report | **保留** | 无聊天正例 |
| `page01..08/prompt.ts` | `FACE*_TASK_PROMPT` / `buildFace*PromptPair` | page generate | system/user | 报告 | Report | **保留** | 结构任务 |
| `page*/architecture/prompt-templates.ts` | architecture bundles | page generate | system | 报告 | Report | **保留** | 架构/禁区 |

### E. 共享 / 死代码

| 文件 | 调用方 | 决定 | 原因 |
|---|---|---|---|
| `plainspeak-voice.ts` | base-analysis / legacy products | **不改** | 非 POJU 对话链 |
| `oriental-counselor-base.ts` | stitch/helpers | **保留 helpers** | 不全量删 |
| `legacy-poju-prompt.ts` | 无 runtime | **已删除** | 死代码 |

## 本轮删除的残留类别

- V5 NODES：轮数预期、可照抄不足信息句、接住→关联→拐回步骤、2–4 句洞见、结论+提问组合
- V6 Collecting 动态：先接住再提问顺序、2–4 句长度
- V6 Opening catch-user：首句点名接住顺序；重复「每轮 JSON 必须输出」
- V6 Tracking：固定欢迎台词
- V5 Collecting first-insight：2–4 句固定长度

## 测试

- `scripts/test-di2-prompt-production-builders-no-samples.ts`：真实调用 `buildPhaseTransportInputV6` / `build*TaskBlockV6` / V5 `buildPojuSystemPrompt`+`buildCollectingTaskBlock`+transport / report prompt 源与 Face01/02 builder。
- 真实多轮 GPT：**未执行**，不标体验 PASS。
