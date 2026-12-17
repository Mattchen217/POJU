# DI21 PFA USER 输入清理 — Phase 1 FU3 交付回执

| Field | Value |
|-------|-------|
| **Repository** | Mattchen217/POJU |
| **Branch** | `main` |
| **Start SHA** | `4b70e4bbe16bd91e883e49b2c7c3f621e82de83e` |
| **Code SHA** | `47884a11209ce661dc9c981fc5a3a20da552d271` |
| **Final HEAD** | `47884a11209ce661dc9c981fc5a3a20da552d271` (code; docs stamp may advance tip) |
| **Scope** | FU3 — 空 `statement_bodies` 省略、完整对象级组净收益门控、四柱权威与生产路径对齐、13 Facts 全字段回归 |
| **Primary / high / Live / Deploy / sw.js** | **均未改** |

**Status:** FU3 已交付。**STOP — 等待独立审查。不得宣称 PFA Phase 1 PASS。不得开始 Primary。**

---

## 1. 逐项修复

### 1.1 空 `statement_bodies` 省略
- `buildPresentBackground` / `serializePfaRealityBackgroundReadonly`：仅当至少一组通过完整对象净收益门控时才写入 `statement_bodies`。
- 无共享时属性完全省略（不再序列化 `"statement_bodies": {}`）。
- 类型：`statement_bodies?: Record<string, string>`。
- ref resolver / collect refs / size diagnostics / Developer Prompt：属性缺失按「无共享」处理。
- 无共享时 `shared_statement_body_savings_bytes === 0`（不会因空 `{}` 变负）。

### 1.2 完整对象级组净收益门控
- 生产决策走 `decidePfaStatementSharing()`：按稳定 first-seen 顺序，对每个候选组在**当前完整** `reality_background_readonly` JSON 上试加共享，仅当 UTF-8 字节**严格减少**才采纳。
- 外层 `statement_bodies` 首次出现成本计入第一组增量；后续组在已 compact 对象上算真实增量。
- **验收等式**：`Σ(group_savings) === inline_bg_bytes − compact_bg_bytes`（多组混合成立）。
- 不用 `Math.max(0, …)` 掩盖负收益；负增量组保持 inline。
- `measureStatementShareGroupNetSavings` 保留为 deprecated 内层估计，**不**再驱动生产共享决策。

### 1.3 四柱来源分类与生产路径对齐
- 代码证据：`buildProfileStructured` 先 `extractPillarsDetail(chart)`；与旧 `chartZhuweiComplete` 同一组干支完备门 → 完整 chart 必得 `pillars_detail`，部分/无 chart → 无 detail。
- **移除**不可达的 `chart_zhuwei_detail` 权威标签与 `chartZhuweiComplete` helper。
- 生产权威仅：`pillars_detail` | `profile_bazi_fallback`。
- Fallback 在 PFA USER（`four_pillars_authority`）与 Developer Prompt 中明确为非完整 chart detail 权威。
- 不再用手工注入 `chart_zhuwei_detail` 的测试冒充生产路径。

### 1.4 13 Facts 元数据
- FU3-6：逐条断言 fact_id / status / verification_level / source_stage / source_turn_id / user_confirmed / fact_roles / related_dir_ids / corrects_fact_ids；去重只影响 statement 序列化，不合并 Fact 记录。

---

## 2. 修改文件

| Path | Change |
|------|--------|
| `lib/poju/decision-intake/pfa-user-turn-payload.ts` | 完整对象门控；省略空 bodies；诊断等式 |
| `lib/calculations/build-profile-structured.ts` | 移除 `chart_zhuwei_detail`；权威二值 |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | 二值权威 + 省略空 bodies 合同 |
| `lib/poju/decision-intake/index.ts` | 导出 `decidePfaStatementSharing` 等 |
| `scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts` | FU3-1…8 + F1/R1 三副本门控 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU3-DELIVERY-RECEIPT.md` | 本回执 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU3-SOURCE-REVIEW.diff` | 完整 diff |

---

## 3. 测试结果

```text
test-di21-pfa-user-input-cleanup-phase1-offline.ts → 27 passed, 0 failed
  FU3-1 short dup: omit statement_bodies; bg bytes not larger
  FU3-2 no dup: omit statement_bodies
  FU3-3 long share; Σ groups === full-object delta
  FU3-4 long fact_id / escapes / non-ASCII exact
  FU3-5 mixed short+long
  FU3-6 13 Facts full metadata
  FU3-7 production authority: detail vs fallback only
  FU3-8 prompt: fallback + omit empty bodies + two authority values
  S1: fact_net=43 groups={"a1":11,"b1":32}  (11+32=43)
test-di21-g-pfa-evidence-terms.ts → 9 passed
test-di21-p2-primary-pfa-prompt-separation.ts → 24 passed
pnpm exec tsc --noEmit -p tsconfig.json → exit 0
git diff --check (FU3 paths) → clean (CRLF warnings only)
```

---

## 4. 字节对比（fixture · 非 Token）

### 4.1 无共享 / 短文本重复
| Scenario | `statement_bodies` | group report | fact_net |
|----------|-------------------|--------------|----------|
| 无重复 Fact | **省略** | `{}` | 0 |
| 短文本重复（如 `"A"`×2） | **省略** | `{}` | 0；完整 bg 字节不增加 |

### 4.2 多组共享（S1 fixture · FU3 门控后）
| Metric | Bytes |
|--------|------:|
| legacy USER | 16661 |
| compact USER | 16477 |
| dilemma_text / dilemma_net | 174 / 141 |
| a1 组增量净节省（付外层属性首次成本） | **11** |
| b1 组增量净节省 | **32** |
| Σ 组级 | **43** |
| 完整 Reality Background 实际净节省 | **43** |
| 差额 | **0** |

FU2 回执曾报 a1=33、b1=32、Σ=65 vs 对象差 43（差 22 = 外层属性）。FU3 将首次外层成本计入第一组增量，等式成立。

---

## 5. 四柱权威可达性（代码证据）

| 路径 | 生产结果 |
|------|----------|
| 完整 chart → `extractPillarsDetail` 成功 | `four_pillars_authority = pillars_detail` |
| 部分/无 chart → 无 `pillars_detail` | `four_pillars_authority = profile_bazi_fallback` |
| `chart_zhuwei_detail` | **已移除**；与 extract 同一完备门，无法作为独立生产路径 |

---

## 6. 未解决

1. goal≡utterance 仍双份全文（合同）。
2. `allowed_term_manifest` 体积仍大（职责保留）。
3. 无 Live Provider Usage。
4. 旧会话无 IndexedDB 写回迁移。
5. 模型是否遵守 ref / fallback 提示 — 仅离线结构验证。
6. **Primary 未开始。**
7. deprecated `measureStatementShareGroupNetSavings` 仍导出（内层估计；生产不用）。

**不得因 27 passed 宣布 Phase 1 PASS。**
