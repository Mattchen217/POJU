# DI21-H H5-R5-R3 — Primary Output Chain FU1

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `d67ac2409dca594d81eae49e56474e1d29fb83f9` |
| **Prior implementation** | `4d589dfff4013531f12ed35e6e3d3626b5f9e090` |
| **Code SHA (this FU1)** | `184a6ee3a9514c5ff882501d2622e6919e648394` |
| **Final HEAD / `origin/main` tip** | `184a6ee3a9514c5ff882501d2622e6919e648394` (may advance one docs annotate) |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **`public/sw.js`** | unchanged (content SHA-256 `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b`; Git blob unchanged vs baseline) |

**Status:** FU1 implementation + offline verification complete. **Await independent review.** Do **not** declare Primary Output Chain PASS.

---

## 1. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/invalidate-unauthorized-ask-plan.ts` | `invalidateOrdinaryUnsentAskPlan` — plan-id / Path-pair matching clear |
| `lib/poju/decision-intake/collecting-assistant-finalize.ts` | **New** production finalizer (flags / provenance / audit / attestation) |
| `lib/poju/agent.ts` | All collecting return paths through finalizer; ordinary guard fail clears unsent plan; already-sent / CAS paths no longer bypass stamp |
| `lib/poju/decision-intake/types.ts` | `FormalAskAudit.stage` += `primary_output_parse` |
| `lib/poju/decision-intake/primary-qa-model.ts` | `failure_audit` on Primary fail; Path peek fields; stage matrix |
| `lib/poju/decision-intake/adaptive-turn.ts` | Propagate failure_audit; salvage replies on more Primary-fail paths |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU1-5.1–5.4 offline cases |
| `docs/.../DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-FU1-DELIVERY-RECEIPT.md` | This receipt |

---

## 2. Final guard cleanup (plan-ID matching)

`invalidateOrdinaryUnsentAskPlan({ session, rejected_plan, reason })`:

1. Clears `adaptive_ask_plan` only when `plan_id` matches.
2. Clears `next_question_plan` only when `plan_id` matches.
3. Clears Path `selected_need_id` / `formal_question` only when Path Need ∈ plan.need_ids **and** Path formal_question === plan.question_text.
4. Preserves `last_sent_question`, budget, DIR depth, and unrelated / dedicated plans.

`plan_already_sent` with matching `last_sent_question.plan_id` → idempotent re-present (`sent`), not rejection.

---

## 3. Early-return finalization coverage

`finalizeCollectingAssistantMessage` is the single stamp helper Agent uses after content settles. Covered paths:

- ordinary attached / rejected
- already-sent re-present (no early return)
- clarification CAS keep-ask / fallback (no early return)
- natural-only / no-plan turns

---

## 4. Primary failure-stage audit matrix

| Failure | stage | status | notes |
|---------|-------|--------|-------|
| invalid JSON / transport | `not_attempted` | `not_required` | |
| answer / narrative / assessment / protection | `primary_output_parse` | `not_required` | |
| Path parse with selection attempted | `primary_path_parse` | `rejected` | peeks Need ID + formal_question_present |
| Path parse without selection | `primary_path_parse` | `not_required` | |

---

## 5. Verification

### Executed

| Check | Result |
|-------|--------|
| Chain repair + FU1 offline | **16 passed, 0 failed** |
| H5-R5-R3 primary-owned offline | **28 passed, 0 failed** |
| DI21-C | **26 passed, 0 failed** |
| `tsc --noEmit` | **exit 0** |
| `pnpm build` | **exit 0**; sw.js restored |
| Live / deploy | **not executed** |
| Diff-check script | **not present** in package.json |

### Known unrelated

| Check | Result |
|-------|--------|
| DI21-G | **15/16** — pre-existing PFA `/代码不预筛 traits/` (out of scope) |

---

## 6. STOP

Await independent FU1 review. Offline green ≠ live Primary PASS.
