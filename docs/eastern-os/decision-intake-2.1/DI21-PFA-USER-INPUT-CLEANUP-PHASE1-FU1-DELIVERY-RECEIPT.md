# DI21 PFA USER 输入清理 — Phase 1 FU1 交付回执

| Field | Value |
|-------|-------|
| **Repository** | Mattchen217/POJU |
| **Branch** | `main` |
| **Start SHA** | `990cb4a1dc353f6206a53a1cacbdc74d72033959`（origin/main tip at FU1 start） |
| **Code SHA** | `a971b74515a5b64b113624d14f4998dda978cabd` |
| **Final HEAD** | `f8a6bb8c383c54e0e037e50724249c9b44c455ea`（docs tip；**Code SHA**=`a971b745`） |
| **Scope** | Independent Review FU1 — 测试有效性 / Fact 全文去重语义 / ref 合同 / 体积诊断 / 四柱边界 |
| **Primary Q&A** | **未改** |
| **推理档位** | **high（未改）** |
| **Live / Deploy** | **0** |
| **`public/sw.js`** | 未改 |

**Status:** FU1 已交付。**STOP — 等待下一次独立审查。不得宣称 PFA Phase 1 PASS。不得开始 Primary 输入清理。**

---

## 1. 逐项修复

### 1.1 无效测试断言
- 删除 `|| true`、`unresolved === true \|\| false`、`!("stem" in x && false)` 等恒真断言。
- `allowed_term_manifest`：断言 `day_master` / `stem_gui` 的 `term_id`、`localized_name`、`localized_definition`、`source_fields`。
- `pattern`：断言 `pattern_id=caiguan_shuangxian`、concepts、`unresolved === false`。
- enrichment：用日主干 × 时支计算期望 `life_stage` / `stars`，并与 `pillars_detail` / enrichment 对齐。

### 1.2 Fact 去重语义
- **共享键 = RealityFact.statement 原始全文**（非 slice）。
- **模型输入**仍为 `PFA_REALITY_STATEMENT_MODEL_SLICE`（160）摘要；`statement_bodies` 存的是该摘要。
- 前 160 相同、全文不同 → **不共享**（各自 inline 摘要）。
- Prompt 已写明：原始全文相同才共享；缺失 ref 不得编造。

### 1.3 ref 合同
- `resolvePfaUserFieldRef`：`statement_bodies.` 之后整段作为 fact_id（支持含 `.` 的 ID）。
- `collectPfaUserRefs` + 对 `buildQaPersonalFeatureUserPayload()` 全对象：所有 ref 可解析、无 dangling、元数据独立保留。
- dangling / 错误路径 → `null`（测试断言不得伪造）。

### 1.4 体积诊断
- `dilemma_duplicate_text_bytes`：重复正文 gross UTF-8。
- `dilemma_duplicate_net_savings_bytes`：扣除 `{ref}` JSON 开销后的净节省。
- `shared_statement_body_savings_bytes`：**按重复组**计算（legacy N×slice JSON vs 1×body + N×ref），不用平均长度。
- 报告明确区分 chars / UTF-8 bytes；**不是** Provider tokens。

### 1.5 四柱边界
- 新增 `resolveFourPillarsAuthoritySource`：`pillars_detail` | `chart_zhuwei_detail` | `profile_bazi_fallback`。
- 部分柱位缺失 → 整组回退 profile.bazi（禁止 chart/profile 混拼）。
- 无 chart 时 `data_availability.pillars_detail === false`。
- reconcile 后 semantic hour 与 structured 干支一致。

---

## 2. 修改文件

| Path | Change |
|------|--------|
| `lib/poju/decision-intake/pfa-user-turn-payload.ts` | 全文去重键、ref 解析、诊断指标、collectRefs |
| `lib/calculations/build-profile-structured.ts` | `resolveFourPillarsAuthoritySource` + 非混拼注释 |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | 原始全文共享 / 160 摘要 / dangling 规则 |
| `lib/poju/decision-intake/index.ts` | 导出新 helper |
| `scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts` | 重写有效断言套件 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU1-DELIVERY-RECEIPT.md` | 本回执 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU1-SOURCE-REVIEW.diff` | 完整 diff |

---

## 3. 测试列表（真实断言摘要）

| ID | 断言要点 |
|----|----------|
| P1–P5 | 权威源、污染 bazi、部分柱、fallback、reconcile+semantic |
| D1 | dilemma 角色与 ref |
| F1–F5 | 全文相同共享；前缀相同不共享；空/异文；多组；dotted fact_id |
| R1–R2 | 完整 USER 全部 ref 可解析；prompt 合同键 |
| L1–L5 | pattern unresolved=false；ziwei；manifest 字段；enrichment life_stage |
| S1 | dilemma gross/net；两组不同长度 fact 净节省精确相等 |

```text
test-di21-pfa-user-input-cleanup-phase1-offline.ts → 19 passed, 0 failed
test-di21-g-pfa-evidence-terms.ts → 9 passed
test-di21-p2-primary-pfa-prompt-separation.ts → 24 passed
pnpm exec tsc --noEmit -p tsconfig.json → exit 0
git diff --check（本批文件）→ 无 whitespace error（仅 CRLF warning）
```

---

## 4. 离线字节指标（fixture · 非 Token）

| Metric | Value |
|--------|-------|
| legacy USER bytes | 16484 |
| compact USER bytes | 16336 |
| dilemma_duplicate_text_bytes | 174 |
| dilemma_duplicate_net_savings_bytes | 141 |
| shared_statement_body_savings_bytes | 40 |

---

## 5. 仍未解决

1. `user_utterance`≡`formal_decision_goal` 仍双份全文（合同保留）。
2. `allowed_term_manifest` 仍占 profile 大半体积（职责未删）。
3. 无 Provider Usage / Live token 实测。
4. 旧会话 reconcile 仍为投影态纠偏，无 IndexedDB 写回迁移。
5. 模型侧是否真正遵守 ref 协议 — 仅离线结构验证，无 Live。
6. **Primary 输入清理未开始。**

---

## 6. 验收提醒

**不得因测试 19 passed 宣布 Phase 1 PASS。** 等待独立审查批准后再进入 Primary。
