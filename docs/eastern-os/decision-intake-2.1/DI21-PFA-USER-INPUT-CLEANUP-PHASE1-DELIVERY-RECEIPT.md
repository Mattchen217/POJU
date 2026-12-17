# DI21 PFA USER 输入清理 — Phase 1 交付回执

| Field | Value |
|-------|-------|
| **Repository** | Mattchen217/POJU |
| **Branch** | `main`（无 worktree / 无新分支） |
| **Start SHA** | `a10c2e588b362bffcddd2afab6fea8c70f5f248d` |
| **Final HEAD** | `0db6a93849bbf94d02336dbd1c680e157c05e7d0`（code tip；本 stamp 提交若跟进则 tip 再前移 1） |
| **Scope** | PFA USER 输入正确性与重复序列化修复 |
| **Primary Q&A 输入** | **未改** |
| **推理档位** | **保持 high**（未改 Medium / XHigh） |
| **Live model / Deploy** | **0** |
| **`public/sw.js`** | 未纳入提交（若 build 触碰则已还原） |

**Status:** Phase 1 代码与离线测试已交付。**STOP — 等待独立审查。不得据此宣称整体 PASS。不得开始 Primary Q&A 输入清理。**

---

## 1. 命盘时柱权威来源（证据）

| 问题 | 结论 |
|------|------|
| 权威源 | 本机计算器 `getBaziChart` → `chart.八字.柱位详细` → `structured.pillars_detail.*.ganzhi` |
| 冲突根因 | 旧路径把 `structured.four_pillars` 取自可能过期的 `profile.bazi`，而 `pillars_detail` / enrichment / semantic 取自新鲜 chart → 例如 `four_pillars.hour=壬辰` vs `pillars_detail.hour=癸巳` |
| 修复 | `fourPillarsFromChartAuthority`：优先 `pillars_detail`，其次 chart `柱位详细`，最后才回退 `profile.bazi`。缓存读路径 `reconcileStructuredFourPillars` 在投影前对齐。 |
| 禁止 | 按「多数字段一致」投票选时柱；禁止下游各自重算四柱 |

**活算样例（1990-03-24 巳时 · 广州 · TST）：**

- `chart.八字.四柱` = `庚午 己卯 戊子 丁巳`
- `柱位详细.时柱.干支` = `丁巳`
- 故意写入 `profile.bazi.hourPillar=壬辰` 后，`buildProfileStructured` 仍产出 `four_pillars.hour=丁巳`（与 detail 一致）

投影层一致性：`projectPersonalProfileForUser` 先 reconcile，再用 `fourPillarsAgreeWithDetail`；若仍冲突则抛 `pfa_four_pillars_conflict_after_reconcile`（不得静默放过）。

---

## 2. 困境文本

| 字段 | 合同 |
|------|------|
| `turn.formal_decision_goal` | **全文权威**（正式决策目标） |
| `turn.user_utterance` | **全文权威**（本轮用户原始表达；即使与 goal 相同也保留全文，不因省 Token 删角色） |
| `turn.current_question` | 当前调查提问；**仅当**与 goal **全文完全相同** 时写 `{ "ref": "turn.formal_decision_goal" }`，角色不变 |

Developer prompt 已说明 `ref` 解析规则。相似但不相同的文本**不**合并。

---

## 3. 现实事实摘要

| 要求 | 做法 |
|------|------|
| 不同 `fact_id` | **全部保留**（含 status / verification_level / source_* / roles / corrects） |
| 相同 `statement` 正文 | 仅序列化层共享：`statement_bodies.<owner_fact_id>` + 各方 `{ ref }` |
| 禁止 | 合并 Fact 记录、删 ID、把两份来源合成一条 |

---

## 4. 个人资料各层冗余审计（本阶段未删层）

| 层 | 角色 | 本阶段 |
|----|------|--------|
| `structured` | 原始/结构化真算（权威四柱 + detail + enrichment + yongshen…） | **保留完整** |
| `semantic_interpretation` | 术语化派生（非第二套干支权威） | **保留** |
| `allowed_term_manifest` | 术语使用/解释约束白名单 | **保留**（不得因体积大删除） |
| `ziwei_closed_set` + semantic `ziwei` | `closed_set_only` + `unresolved` | **保留启发式/未解析语义** |
| `pattern_authority: heuristic` | 启发式属性 | **保留**；不得升格为确定事实 |
| `relevant_traits` 预筛选 | — | **未引入**；完整命盘仍进 PFA USER |

仅对**已证明**的重复序列化（困境 exact dup、Fact statement exact dup）做引用压缩。

---

## 5. 输入体积诊断（离线 · 非 Provider Token）

Fixture（英文困境全文 ×3 角色 + 两条同文不同 ID 的 Fact + 完整 projected profile）：

| Metric | Legacy turn 序列化 | Compact turn 序列化 |
|--------|--------------------|---------------------|
| USER total bytes（含 profile） | ~15401 | ~15273 |
| Dilemma exact-dup avoided (bytes) | — | ~174（`current_question` → ref） |
| Shared statement body savings (bytes) | — | ~20（短切片；长文会更大） |
| Profile layer chars（compact） | `structured`≈946 · `semantic_interpretation`≈4088 · `allowed_term_manifest`≈8183 | |

**说明：** 字符/字节诊断 ≠ Provider input tokens。本阶段未调用真实模型，无 `generation_id` / cached / reasoning token 实测。Usage 写入能力仍以既有 Primary/`callLLM` 诊断为准；PFA 本阶段只加离线 `measurePfaUserPayloadSizes`。

---

## 6. 修改文件清单

| Path | Change |
|------|--------|
| `lib/calculations/build-profile-structured.ts` | 权威四柱派生 + reconcile + agree-check |
| `lib/poju/decision-intake/personal-profile-context.ts` | 会话缓存 structured 读路径 reconcile |
| `lib/poju/decision-intake/understanding-user-context-projector.ts` | PFA 投影前 reconcile + 冲突硬失败 |
| `lib/poju/decision-intake/pfa-user-turn-payload.ts` | **新建** turn/fact 投影 + size 诊断 + legacy 对比 |
| `lib/poju/decision-intake/qa-personal-feature-analysis.ts` | USER 改走 `buildPfaTurnProjection` |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | 文档化 ref / statement_bodies 合同 |
| `lib/poju/decision-intake/index.ts` | 导出新 helper |
| `scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts` | **新建** 离线回归 |
| `docs/eastern-os/decision-intake-2.1/DI21-PFA-USER-INPUT-CLEANUP-PHASE1-DELIVERY-RECEIPT.md` | 本回执 |

---

## 7. 测试

```text
node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts
→ 13 passed, 0 failed

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-g-pfa-evidence-terms.ts
→ 9 passed, 0 failed

node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-di21-p2-primary-pfa-prompt-separation.ts
→ 24 passed, 0 failed

pnpm exec tsc --noEmit -p tsconfig.json → exit 0
```

覆盖：权威四柱一致、冲突不静默通过、困境原文与角色、Fact ID 不合并、来源/状态/验证级保留、heuristic、ziwei unresolved、完整命盘进 USER、manifest 约束、压缩后合同与体积对比。

---

## 8. 未解决项（供独立审查）

1. **`user_utterance` 与 `formal_decision_goal` 全文相同时仍双份序列化** — 合同要求保留两个角色权威全文；本阶段故意不 ref。
2. **`allowed_term_manifest` 仍占 profile 大半体积** — 职责是术语约束，本阶段不删；若后续压缩须证明消费者可接受子集且不丢约束语义。
3. **`structured` vs `semantic_interpretation` 信息重叠** — 语义层是 term_id 派生，不是重复干支权威；未做删除。
4. **无 Provider Usage 实测** — 禁止 Live；真实 input/cached/reasoning tokens 待审查通过后另案。
5. **旧 IndexedDB 会话** — 靠投影 reconcile 纠偏；未做一次性迁移写回。
6. **Primary Q&A 输入清理** — **明确未开始**（等本阶段审查通过）。

---

## 9. 验收提醒

本阶段成功标准是：**同一份个人资料在所有 PFA 投影中四柱一致；压缩前后事实、来源、限制与原始表达无非预期丢失。** Token 降幅是次要观测值，不得单独作为 PASS 依据。
