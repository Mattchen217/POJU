# DI21 PFA USER 输入清理 — Phase 1 FU4 交付回执

| Field | Value |
|-------|-------|
| **Repository** | Mattchen217/POJU |
| **Branch** | `main` |
| **Start SHA** | `0e7f032214c44f4ccf2e906489a471174a8b1710` |
| **Code SHA** | `6914c9bcc5c9d31107bc43f8a534317061881fbe` |
| **Final docs tip** | `9791acc9e5f7342a7259d1eed3aebe52fcf43e7c` |
| **Scope** | FU4 — 困境三字段精确去重（`current_question` + `user_utterance` 可 ref goal）+ 净节省门控 + 分字段字节诊断；强化 FU3-4 |
| **Primary / high / Live / Deploy / sw.js** | **均未改** |

**Status:** FU4 已交付。**STOP — 等待独立审查。不得宣称 PFA Phase 1 PASS。不得开始 Primary。**

---

## 1. 逐项修复

### 1.1 困境字段精确去重
- `formal_decision_goal`：始终全文（canonical source）。
- `current_question` / `user_utterance`：仅当与 goal **全文完全相同**且 `JSON.stringify(plain)` UTF-8 字节 − `JSON.stringify({ref})` **严格 > 0** 时改为 `{ "ref": "turn.formal_decision_goal" }`。
- 短文本（如 `"q"`）ref 会增大输入 → 保持 inline。
- 前缀相同但不全等 → 不 ref。
- 字段键与语义角色保留；ref 只共享正文。

### 1.2 Developer Prompt
- 标明三角色独立；`user_utterance` 也可 ref；不得把三字段当同一业务字段；路径缺失不得编造。

### 1.3 Ref 收集 / 解析
- `collectPfaUserRefs` 同时收集 `current_question` 与 `user_utterance` 的 ref。
- 完整 payload 回归：双 ref、单字段 ref、短文本 inline、无 dangling。

### 1.4 字节诊断
- `dilemma_current_question` / `dilemma_user_utterance`：各自 `text_bytes` / `net_savings_bytes` / `uses_ref`。
- `dilemma_duplicate_*` = 两字段合计。
- `dilemma_turn_net_savings_bytes` = 完整 turn JSON（困境字段内联）− compact turn；**必须等于**合计 net。
- 决策路径不使用 `Math.max(0, …)` 掩盖负收益。

### 1.5 FU3-4 强化
- 长 Fact ID：强制 `total_savings_bytes === 0` 且无 bodies，并断言完整 JSON 差为 0。
- 转义 / 非 ASCII 长正文：强制 `total_savings_bytes > 0` 且组级和 === 对象差（无条件跳过）。

---

## 2. 修改文件

| Path | Change |
|------|--------|
| `lib/poju/decision-intake/pfa-user-turn-payload.ts` | 困境 ref 门控；分字段诊断；collect utterance refs |
| `lib/poju/decision-intake/qa-personal-feature-analysis-prompt.ts` | 三角色 + utterance ref 合同 |
| `lib/poju/decision-intake/index.ts` | 导出 helper |
| `scripts/test-di21-pfa-user-input-cleanup-phase1-offline.ts` | D1/S1/FU3-4 + FU4-1…6 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU4-DELIVERY-RECEIPT.md` | 本回执 |
| `docs/.../DI21-PFA-USER-INPUT-CLEANUP-PHASE1-FU4-SOURCE-REVIEW.diff` | 完整 diff |

---

## 3. 困境 JSON 示例（三字段全同 · 足够长）

**压缩前（语义示意）**
```json
{
  "formal_decision_goal": "<DILEMMA full text>",
  "current_question": "<DILEMMA full text>",
  "user_utterance": "<DILEMMA full text>"
}
```

**压缩后**
```json
{
  "formal_decision_goal": "<DILEMMA full text>",
  "current_question": { "ref": "turn.formal_decision_goal" },
  "user_utterance": { "ref": "turn.formal_decision_goal" }
}
```

正文只序列化一次；三键仍在。

---

## 4. 字节对比（fixture · 非 Token）

| Metric | Bytes |
|--------|------:|
| legacy USER | 16661 |
| compact USER | 16336 |
| dilemma_text（q+u gross） | 348 |
| dilemma_net（合计） | 282 |
| current_question net | 141 |
| user_utterance net | 141 |
| fact_net（reality_bg） | 43 |
| groups | `a1:11`, `b1:32` |

相对 FU3（compact 16477，仅 q 的 dilemma_net 141）：本轮多压缩 utterance ≈141 → compact 16336。

短文本三字段全为 `"q"`：全部 inline；`dilemma_net=0`；`turn_net=0`。

---

## 5. 测试结果

```text
test-di21-pfa-user-input-cleanup-phase1-offline.ts → 33 passed, 0 failed
test-di21-g-pfa-evidence-terms.ts → 9 passed
test-di21-p2-primary-pfa-prompt-separation.ts → 24 passed
pnpm exec tsc --noEmit → exit 0
git diff --check (FU4 paths) → clean (CRLF warnings only)
```

---

## 6. 未解决

1. `allowed_term_manifest` 体积仍大（职责保留）。
2. 无 Live Provider Usage / 模型是否遵守 ref — 后续 Live。
3. 旧会话无 IndexedDB 写回迁移。
4. **Primary 未开始。**

**不得因 33 passed 宣布 Phase 1 PASS。**
