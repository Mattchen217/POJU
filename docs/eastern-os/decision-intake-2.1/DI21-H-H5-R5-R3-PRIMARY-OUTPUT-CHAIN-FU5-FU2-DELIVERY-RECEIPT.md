# DI21-H H5-R5-R3 — Primary Output Chain FU5-FU2

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `1a3c14efc2dd0338d15824ac4d80aa1e7a29e3a4` |
| **Code SHA** | `ca4cf4c41c8e3e9be115ef19e060bf3ebb916b17` |
| **Final docs tip** | `3481cb9b7a25fd22917d6bc66d1bbb642f4f805e` |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **UI** | **not modified** |
| **high / provider / routing** | **unchanged** |
| **`public/sw.js`** | **unchanged** |

**Status:** FU5-FU2 compatibility fix complete. **STOP — await independent review.** Do **not** declare FU5 PASS. Do **not** start UI.

---

## 1. Fix

Restored nullish alias selection for already_sufficient evidence fields:

```ts
const rawAnchorField = o.evidence_anchors ?? o.evidence_fact_ids;
```

- `null` / `undefined` / absent `evidence_anchors` → fall back to `evidence_fact_ids`
- Non-null primary (including malformed array/string/empty array) takes precedence; no fallback
- Selected field still goes through `parseStrictAlreadySufficientAnchorList()` unchanged

FU5-FU1 strict validation, diagnostics delivery, malformed-row fail-closed, and authorization boundaries were **not** modified beyond this one selection line.

---

## 2. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/report-need-primary-contract.ts` | Restore `??` alias |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU5-FU2 A–F |
| `docs/.../FU5-FU2-DELIVERY-RECEIPT.md` | This receipt |
| `docs/.../FU5-FU2-SOURCE-REVIEW.diff` | Full diff |

---

## 3. Verification (this run)

```text
output-chain offline → Done: 47 passed, 0 failed (exit 0); includes FU5-FU2
investigation-path → 28 passed, 0 failed (exit 0)
H2 report need → 33 passed, 0 failed (exit 0)
P1 salvage → 13 passed, 0 failed (exit 0)
pnpm exec tsc --noEmit → exit 0
git diff --check → clean (CRLF warnings only)
sw.js → unchanged
```

---

## 4. Unresolved

1. FU5 overall still pending independent re-review PASS.
2. UI phase remains frozen.
3. No Live / real model calls.

**STOP.**
