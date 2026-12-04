# POJU Prompt Inventory（2026-12-04 · post full cleanup）

起始审计基准：`2bd2fca9`。本轮清理后 HEAD 见交付回执。

## 调用链摘要

### A. DI2 主对话（生产 collecting 成功路径）

| 层 | 来源 | 消息 | 用户可见回复作者？ | 处理 |
|---|---|---|---|---|
| system | `EASTERN_OS_PERSONA` | system[0] | 否（人格） | 保留 · 唯一人格权威 |
| system | `UNDERSTANDING_TASK_PROMPT` | system[1] | 否（任务） | 保留 · 无正例 |
| user | `buildUnderstandingUserPayload` | user[0] | 否（数据/契约） | 保留 |
| 内部 | `answer-interpretation-model` | 另一次 Luna JSON | 否 | 保留 |

### B. V6 通用对话（`ENABLE_POJU_V6` 默认 true）

| 层 | 来源 | 消息 | 处理 |
|---|---|---|---|
| system | `buildPojuSystemPromptV6` = persona + redlines | system | 保留 · persona 对齐 EASTERN_OS |
| user prepend | control plane + snapshot + taskBlock | user | 已清正例/冲突锋利指令 |
| opening/collecting/confirmation/delivery/tracking `*‑v6.ts` | phase rules | taskBlock | 已清模板；**非影子实现** |

### C. V5 回退（`ENABLE_POJU_V6=false`）

| 层 | 来源 | 处理 |
|---|---|---|
| system | `buildPojuChatCoreSections`（含统一 `POJU_IDENTITY`=EASTERN_OS_PERSONA） | 已统一人格；已删承接正例 |
| user | snapshot + taskBlock | 保留机器契约 |
| V5 phase files | 无独立正例台词（规则在 NODES） | 保留 |

### D. 报告 decision-report-v2

独立 system + page task/architecture；**无完整正面段落范例**。不注入聊天 Persona。Page03 仍代码生成。

### E. 共享 / 死代码

| 文件 | 调用方 | 处理 |
|---|---|---|
| `plainspeak-voice.ts` | base-analysis / legacy Match·Syncro·Glyph | **不改**（非 POJU 对话链） |
| `oriental-counselor-base.ts` | stitch/helpers used by POJU | **保留 helpers**；`ORIENTAL_COUNSELOR_BASE` 字符串不进 POJU 对话 |
| `legacy-poju-prompt.ts` | 无 runtime import | **删除** |

## 分类原则

- **保留**：Persona / Mission / Authority / Schema / Gate / Product CTA / 负面禁类
- **删除**：正面回复范例、固定共情/追问句式、好/坏对照、固定字数、强制「洞察+提问」骨架
- **合并**：V5/V6 人格统一到 `EASTERN_OS_PERSONA`
- **冲突消除**：去掉 V6「不靠暖/不安抚/一针见血」与全局共情原则的对抗指令
