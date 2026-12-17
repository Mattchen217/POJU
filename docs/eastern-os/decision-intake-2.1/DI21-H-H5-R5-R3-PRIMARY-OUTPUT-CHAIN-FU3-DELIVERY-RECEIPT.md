# DI21-H H5-R5-R3 — Primary Output Chain FU3

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `a27fef6db684173728fbf8110b909d3b4c8e949d` (`origin/main` tip at start) |
| **FU2 code SHA** | `5c8a020b6814e74db1d7893d03ec0429b897a640` |
| **Code SHA (this FU3)** | `0593389d0bbf538e4beb883160a4539abdde0653` |
| **Final HEAD / `origin/main` tip** | `0593389d0bbf538e4beb883160a4539abdde0653` (docs annotate may advance tip) |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **`public/sw.js` before** | `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` |
| **`public/sw.js` after** | `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` (restored after `pnpm build`) |

**Status:** FU3 implementation + offline verification complete. **Await independent review.** Do **not** declare Primary Output Chain PASS.

---

## 1. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/collecting-assistant-finalize.ts` | Audit: only `pending` → `sent`; independent natural/authorized display flags; `promotePendingFormalAskAuditToSent` |
| `lib/poju/agent.ts` | Already-sent / plan_already_sent paths use promote helper (preserve diagnostic audits) |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU3-A/B + extend FU2-C through Agent finalization |
| `docs/.../DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-FU3-DELIVERY-RECEIPT.md` | This receipt |

**Not modified:** `public/sw.js`.

---

## 2. Audit transition matrix

| Incoming `formal_ask_audit.status` | Authorized ask displayed + `mark_audit_sent` | Result |
|------------------------------------|-----------------------------------------------|--------|
| `pending` | yes | → `stage/status: sent`, `reason: null` |
| `not_required` | yes | **unchanged** (stage + reason preserved) |
| `rejected` | yes | **unchanged** (stage + reason preserved) |
| `sent` | yes | **unchanged** |
| any | no / not authorized | unchanged |

Shared helper: `promotePendingFormalAskAuditToSent` — used by finalizer and Agent already-sent re-present paths so diagnostic audits are not rewritten to `sent` before stamp.

---

## 3. Pending Answer diagnostic audit survives Agent finalization

**Evidence:** offline `FU2-C` (extended):

1. `runAdaptiveQuestionTurn` → Primary fail → `formal_ask_audit` = `primary_output_parse` / `not_required` + reason.
2. Same turn injected via `__testOnlyCollectingDcTurn` into `handleUserMessage` (production collecting finalization).
3. Final Assistant message asserts:
   - Clarification question displayed; `di2_authorized_ask_displayed === true`
   - `conversation_provenance.kind === "assistant_formal_question"`
   - `di2_formal_ask_audit.stage === "primary_output_parse"`
   - `di2_formal_ask_audit.status === "not_required"`
   - Original diagnostic `reason` intact
   - Not rewritten to `sent` / `rejected`
   - Pending Answer remains `pending`; budget / `last_sent_question` unchanged

Focused finalizer: `FU3-A.1`–`FU3-A.4`.

---

## 4. Independent display flags

| Input | `di2_natural_reply_displayed` | `di2_authorized_ask_displayed` | Provenance |
|-------|-------------------------------|--------------------------------|------------|
| natural + authorized | `true` | `true` | `assistant_formal_question` |
| natural only | `true` | `false` | `assistant_natural_response` |
| formal only | `false` | `true` | `assistant_formal_question` |
| pure readiness (`m21_readiness_stop`) | `false` | `false` | `assistant_natural_response` |

**Evidence:** `FU3-B both display flags true…`, plus retained FU1/FU2 natural / readiness / guard-reject cases.

---

## 5. Verification

### Executed

| Check | Command | Result |
|-------|---------|--------|
| Chain + FU1 + FU2 + FU3 | `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | **31 passed, 0 failed** |
| H5-R5-R3 primary-owned | `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts` | **28 passed, 0 failed** |
| DI21-C | `pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts` | **26 passed, 0 failed** |
| `tsc --noEmit` | `pnpm exec tsc --noEmit` | **exit 0** |
| `pnpm build` | `pnpm build` | **exit 0**; `public/sw.js` restored |
| `git diff --check` | scoped on FU3 files | **exit 0** |
| Live / deploy | — | **not executed** |

---

## 6. STOP

Await independent FU3 review. Offline green ≠ live Primary PASS. Do not start another stage.
