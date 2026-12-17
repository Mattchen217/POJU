# DI21-H H5-R5-R3 — Primary Output Chain Repair

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `c59db8e346a4b12b607caaf34040010e86d1268d` |
| **Code SHA (this commit)** | `4d589dfff4013531f12ed35e6e3d3626b5f9e090` |
| **Final HEAD / `origin/main` tip** | `d86d568c74fa44335f6b59b7126be9ad434547cd` (annotate tip after code SHA stamp; may advance one docs commit) |
| **Branch** | `main` (direct; no branch / worktree) |
| **Live / Luna / OpenRouter this round** | **0 requests** |
| **Deploy** | **not executed** |
| **`public/sw.js`** | unchanged (`ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` before & after restore) |

**Status:** implementation + offline verification complete. **Await independent review.** Do **not** declare Primary output-chain PASS. Offline ≠ live model proof.

---

## 1. Files changed (this repair)

### Production

| Path | Purpose |
|------|---------|
| `lib/poju/decision-intake/report-need-primary-contract.ts` | Shared `evaluatePrimaryNeedStructuralEligibility` / `buildStructuralNeedAssociations`; `formal_selection_eligible` + block reason on projection; resolver: structural then assessment |
| `lib/poju/decision-intake/primary-qa-developer-prompt.ts` | Formal selection eligibility contract for Primary |
| `lib/poju/decision-intake/primary-qa-model.ts` | Early parse of `response_text` + `suggested_replies`; `salvage_suggested_replies` on Path/Need failure |
| `lib/poju/decision-intake/adaptive-turn.ts` | No silent discard when selection rejected; `formal_ask_audit`; `pending_send`; salvage replies on Primary fail |
| `lib/poju/decision-intake/types.ts` | `FormalAskAudit`; `formal_ask: pending_send` |
| `lib/poju/collecting-dc-turn.ts` | Propagate `formal_ask_audit` |
| `lib/poju/agent.ts` | Final content → guard → auth flags → sign; keep natural reply + options on ordinary guard fail |
| `lib/poju/types.ts` | `meta.di2_formal_ask_audit` |
| `lib/poju/composer-options.ts` | **New** — `deriveActiveComposerOptions` (+ diag); reply-window so system_status does not hide chips |
| `components/poju/POJUChatUI.tsx` | UI uses production helper |

### Tests / docs

| Path | Purpose |
|------|---------|
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | §7 offline matrix (eligibility, must_ask, salvage, guard, composer chain) |
| `docs/eastern-os/decision-intake-2.1/DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-REPAIR-DELIVERY-RECEIPT.md` | This receipt |

---

## 2. Need selection eligibility (shared)

- **Helper:** `evaluatePrimaryNeedStructuralEligibility` → `buildStructuralNeedAssociations`
- **Used by:** `projectReportInformationNeedsForPrimary` (sets `formal_selection_eligible` / `formal_selection_block_reason`) and `resolvePrimarySelectedNeed` (structural first, then assessment)
- **Not eligibility credentials:** model-returned booleans / USER projection flags are hints only; server re-checks
- **Not removed from SSOT projection:** blocked Needs stay in full `report_information_needs` for understanding / relevant_later
- **`user_ask_eligible`:** coarse surface only; prompt forbids treating it as full formal auth

---

## 3. Attachment-sample fixture results (offline)

| Fixture | Result |
|---------|--------|
| Legal DC/Blueprint, `need:dc:DIR-STATUS-QUO` + English `formal_question` | `outcome=planned`; `plan.question_text` verbatim; `formal_ask=pending_send`; 3 suggested replies retained; no premature `last_sent` |
| `dir_out_of_blueprint` | exact reason |
| `dir_missing_from_dc` | exact reason |
| `dir_deprecated` | exact reason (DC mutated after blueprint ensure) |
| `dir_already_resolved:known` / `n_a` | exact reason |
| `dir_answered_for_intake` | exact reason |
| Assessment `relevant_now` cannot bypass structural fail | asserted |

---

## 4. Formal-ask gate stages

| Stage | When recorded |
|-------|----------------|
| `primary_path_parse` | Primary Path / parse fail |
| `need_policy` | must_ask without selection / policy deny |
| `need_resolution` | DC/Blueprint/DIR/DDR/FactRole fail |
| `scope_budget` | plan validation / budget reject; also `pending` after plan ready |
| `final_send_guard` | agent `guardAndAttachAuthorizedQuestion` attached=false |
| `sent` | attached=true after final stamp |
| `not_attempted` | no ordinary formal ask attempted |

`primary_partial.post_dc_candidate_validation`: `not_evaluated` / `passed` / `rejected` / `not_required` (no longer hard-coded `not_required` on all auth fails).

`formal_ask`: `pending_send` until final guard attaches → `authorized` / `rejected`.

---

## 5. Primary parser salvage options

Path parse fail with valid natural reply + 3 distinct suggested_replies → `ok:false` + `salvage_response_text` + `salvage_suggested_replies` (12/12 chain-repair suite).

AdaptiveTurn Primary fail / ask reject keeps validated replies; does not invent formal plan.

---

## 6. Three suggested replies chain (offline)

Model JSON → Primary normalize/salvage → AdaptiveTurnResult → agent-style `options` map → `filterVisibleChatMessages` → `deriveActiveComposerOptions` → chips.

Also: system_status after options does not hide chips; `consumeReplyOptionsOnSession` + new user message clears window.

---

## 7. Final guard / budget / signature

| Case | Result |
|------|--------|
| Guard fail (hard budget) | `attached=false`; no new `last_sent`; budget unchanged |
| Guard success | `last_sent.question_text === formal_question`; asked_count +1 |
| Replay same plan | `plan_already_sent`; no double charge |
| Agent ordinary guard fail | natural reply preferred; `m1_authorized_question` cleared; `di2_authorized_ask_displayed=false`; audit `final_send_guard`; attestation after final content |

---

## 8. Verification executed vs not

### Executed

| Suite / check | Result |
|---------------|--------|
| `test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | **12 passed, 0 failed** |
| `test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts` | **28 passed, 0 failed** |
| `test-di21-c-personal-feature-analysis.ts` | **26 passed, 0 failed** |
| `pnpm exec tsc --noEmit` | **exit 0** |
| `pnpm build` | **exit 0** (local verify); `public/sw.js` restored to baseline SHA |
| Live Model / Provider / OpenRouter | **not executed** |
| Deploy | **not executed** |

### Executed with unrelated pre-existing fail (not caused by this repair)

| Suite | Result |
|-------|--------|
| `test-di21-g-core-persona.ts` | **15 passed, 1 failed** — asserts `/代码不预筛 traits/` in PFA developer prompt (PFA copy drift; out of scope; not modified this round) |

### Not executed

- Any Live / Luna / OpenRouter Primary turn
- Diff-check script (no package script named `diff-check` in this repo)
- Deploy / production traffic

---

## 9. Explicit non-goals (honored)

- No code picking Need / rewriting `formal_question`
- No relaxing DC/Blueprint/DDR/FactRole/budget
- No language keyword tables
- No PFA expansion
- No Live / deploy
- `public/sw.js` SHA identical before commit vs baseline

---

## 10. STOP

Await independent review of Primary Output Chain Repair. **Do not claim live Primary PASS from offline green.**
