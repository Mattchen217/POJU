# DI21-H H5-R5-R3 — Primary Output Chain FU2

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `e7f47ed433776c832bb1a59245abc0f803b06f21` (`origin/main` tip at start) |
| **FU1 code SHA** | `184a6ee3a9514c5ff882501d2622e6919e648394` |
| **Code SHA (this FU2)** | `5c8a020b6814e74db1d7893d03ec0429b897a640` |
| **Final HEAD / `origin/main` tip** | `5c8a020b6814e74db1d7893d03ec0429b897a640` (may advance one docs annotate) |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **`public/sw.js` before** | `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` |
| **`public/sw.js` after** | `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` (restored after `pnpm build`) |

**Status:** FU2 implementation + offline verification complete. **Await independent review.** Do **not** declare Primary Output Chain PASS.

---

## 1. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/collecting-assistant-finalize.ts` | Readiness provenance (`m21_readiness_stop` → `assistant_natural_response`); shared `finalizeCollectingAssistantTurn` + server-signer resolve |
| `lib/poju/agent.ts` | Route remaining M1 collecting early returns through shared finalizer; happy-path uses same turn helper; `__testOnlyCollectingFinalizeSign` |
| `lib/poju/decision-intake/adaptive-turn.ts` | Pending Answer Primary-fail audit propagation (`status: not_required`) |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU2-A/B/C offline cases (Agent path + readiness + Pending Answer) |
| `docs/.../DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-FU2-DELIVERY-RECEIPT.md` | This receipt |

**Not modified:** `public/sw.js` (content SHA unchanged vs baseline).

---

## 2. Early-return coverage matrix

All collecting Assistant returns use `finalizeCollectingAssistantTurn` → `finalizeCollectingAssistantMessage`.

| Path | Agent location | Finalizer |
|------|----------------|-----------|
| Answer Interpretation fail | `answer_interpretation_failed` / `invalid_schema` | `finalizeCollectingAssistantTurn` |
| DC persist fail | `persist_failed` / `persist_threw` | `finalizeCollectingAssistantTurn` |
| Understanding fail-closed | `m1UnderstandingFailClosed` | `finalizeCollectingAssistantTurn` |
| No authorized Q / no natural | `no_authorized_question` | `finalizeCollectingAssistantTurn` |
| Intake Protection | `intake_warned` / `locked` / `terminated` / `expired` / `continued` | `finalizeCollectingAssistantTurn` then `stampDecisionUnderstandingBoxOnLastUser` |
| Main collecting success / guard / already-sent / clarification | existing DI2 block | `finalizeCollectingAssistantTurn` (same helper) |

For fail/status paths: content + outcome meta preserved; `authorized_ask_displayed: false`; `natural_reply_displayed: false` unless a validated Primary natural reply is shown; `primary_partial` / `formal_ask_audit` passed through when present; attestation when server signer or test hook available.

---

## 3. Readiness provenance

When `meta.m21_readiness_stop === true` and no authorized formal question:

| Flag / field | Value |
|--------------|-------|
| `conversation_provenance.kind` | `assistant_natural_response` |
| `di2_natural_reply_displayed` | actual validated-natural-reply state (`false` for pure readiness) |
| `di2_authorized_ask_displayed` | `false` |

Inference is structural (`m21_readiness_stop` only) — no keyword matching. Readiness + validated natural reply keeps natural provenance with `di2_natural_reply_displayed: true`.

**Evidence:** offline `FU2-B.1`, `FU2-B.2`.

---

## 4. Pending Answer audit scope decision

**In scope for diagnostic completeness; outside ordinary formal-ask authorization rejection.**

Pending Answer owns the clarification ask surface. Primary failure inside `runPendingAnswerResolution` now attaches:

- `formal_ask_audit` via `pendingAnswerPrimaryFailureAudit` (stage from Primary `failure_audit`, **status forced to `not_required`**)
- `primary_partial` from the Primary failure

Fail-closed behavior unchanged: pending preserved, no unclear bump, budget / `last_sent` unchanged, clarification plan still presented.

Does **not** label Pending Answer interpretation failure as a rejected ordinary formal ask (`status !== "rejected"`).

**Evidence:** offline `FU2-C`.

---

## 5. Verification

### Executed

| Check | Command | Result |
|-------|---------|--------|
| Chain repair + FU1 + FU2 | `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | **24 passed, 0 failed** |
| H5-R5-R3 primary-owned | `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts` | **28 passed, 0 failed** |
| DI21-C | `pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts` | **26 passed, 0 failed** |
| `tsc --noEmit` | `pnpm exec tsc --noEmit` | **exit 0** |
| `pnpm build` | `pnpm build` | **exit 0**; `public/sw.js` restored to baseline SHA |
| `git diff --check` | `git diff --check` | **exit 0** (CRLF warnings only; no whitespace errors) |
| Live / deploy | — | **not executed** |

---

## 6. STOP

Await independent FU2 review. Offline green ≠ live Primary PASS. Do not start another stage.
