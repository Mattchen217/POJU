# DI21 PFA USER 输入清理 — Phase 1 FU2 交付回执

| Field | Value |
|-------|-------|
| **Repository** | Mattchen217/POJU |
| **Branch** | `main` |
| **Start SHA** | `22b82ffb2cae6a014c91eace42e7d1a7f00becda` |
| **Code SHA** | `4d6fe9e7ea2d630fb3c0b39566283514e3fba2cd` |
| **Final HEAD** | `4d6fe9e7ea2d630fb3c0b39566283514e3fba2cd` (code; docs stamp may advance tip) |
| **Scope** | FU2 — 短文本不负收益压缩、精确 JSON 字节诊断、取消 RealityFact 静默 12 截断、四柱来源标记 |
| **Primary / high / Live / Deploy / sw.js** | **均未改** |

**Status:** FU2 已交付。**STOP — 等待独立审查。不得宣称 PFA Phase 1 PASS。不得开始 Primary。**

---

## 1. 逐项修复

### 1.1 短文本 / 负收益不压缩
- 按**原始全文**分组后，对每组调用 `measureStatementShareGroupNetSavings`（含 `statement_bodies` 键值 JSON、全部 ref JSON）。
- **仅当 net > 0** 才写入 `statement_bodies` 并用 ref；否则保持 inline。
- 负节省**不会**被截成 0 后仍压缩。

### 1.2 字节诊断
- `shared_statement_body_savings_bytes` = `JSON(inlined reality_background_readonly)` − `JSON(compact bg)`（真实对象差，含 keys / 转义 / refs）。
- `shared_statement_body_group_savings_bytes`：逐 owner 重放决策，报告各组净节省。
- 继续区分 chars / UTF-8 bytes；**不是** Provider tokens。

### 1.3 RealityFact 12 条限制调查
| 路径 | 结论 |
|------|------|
| `DecisionContext.reality_facts` 类型 / versioning / append | **无** 硬性 max=12 |
| Opening seed `slice(0,12)` | 仅 opening 语句抽样，不是 RealityFact 全局上限 |
| Primary / Understanding `slice(0,12)` | 作用于 understood_labels 等，不是 DC facts 数组 |
| **PFA 原 `slice(0,12)`** | **投影层静默截断，无上游硬上限证据 → 已删除** |

现：全部 facts 进入 summaries；`reality_fact_count === included`；`omitted_count === 0`。

### 1.4 四柱来源标记
- `ProfileStructured.four_pillars_authority` 与 `four_pillars` **同一** `resolveFourPillarsAuthoritySource` 路径写入。
- 值：`pillars_detail` | `chart_zhuwei_detail` | `profile_bazi_fallback`。
- reconcile 保留显式非 detail 权威；有 detail 时钉为 `pillars_detail`。
- Developer Prompt：fallback 时不得当作完整 chart 柱位详细权威；`pillars_detail=false` 不得假装 available。

---

## 2. 修改文件

| Path | Change |
|------|--------|
| `lib/poju/decision-intake/pfa-user-turn-payload.ts` | 净节省门控共享；去 12 截断；精确诊断 |
| `lib/calculations/build-profile-structured.ts` | `four_pillars_authority` 字段 + reconcile |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | fallback / 净节省 / 全量 Fact 合同 |
| `lib/poju/decision-intake/index.ts` | 导出 |
| `scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts` | FU2 用例 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU2-DELIVERY-RECEIPT.md` | 本回执 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU2-SOURCE-REVIEW.diff` | 完整 diff |

---

## 3. 测试结果

```text
test-di21-pfa-user-input-cleanup-phase1-offline.ts → 26 passed, 0 failed
  含 FU2-1 短文本不压缩、FU2-3 长 Fact ID 不强制压缩、FU2-5 13 Facts、
  FU2-6 三种四柱来源、S1 精确 JSON delta
test-di21-g-pfa-evidence-terms.ts → 9 passed
test-di21-p2-primary-pfa-prompt-separation.ts → 24 passed
pnpm exec tsc --noEmit → exit 0
```

---

## 4. 离线字节（fixture · 非 Token）

| Metric | Value |
|--------|-------|
| legacy USER bytes | 16661 |
| compact USER bytes | 16477 |
| dilemma_text / dilemma_net | 174 / 141 |
| fact_net（真实 bg JSON delta） | 43 |
| groups | `a1:33`, `b1:32` |

---

## 5. 未解决

1. goal≡utterance 仍双份全文（合同）。
2. `allowed_term_manifest` 体积仍大（职责保留）。
3. 无 Live Provider Usage。
4. 旧会话无 IndexedDB 写回迁移。
5. 模型是否遵守 ref / fallback 提示 — 仅离线结构验证。
6. **Primary 未开始。**

**不得因 26 passed 宣布 Phase 1 PASS。**
