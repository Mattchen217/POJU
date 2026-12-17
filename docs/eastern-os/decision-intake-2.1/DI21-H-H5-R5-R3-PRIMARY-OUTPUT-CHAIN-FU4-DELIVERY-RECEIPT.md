# DI21-H H5-R5-R3 — Primary Output Chain FU4

| Field | Value |
|-------|-------|
| **Start HEAD / baseline** | `cc3d5917afcc8392d5f60bc0c7563678f7933cd5` (`origin/main` tip at start) |
| **FU3 code SHA** | `0593389d0bbf538e4beb883160a4539abdde0653` |
| **Code SHA (this FU4)** | `4970d779a6f0a21d39331379089bdd9629f6574d` |
| **Final HEAD / `origin/main` tip** | `4970d779a6f0a21d39331379089bdd9629f6574d` (docs annotate may advance tip by 1–2 commits) |
| **Branch** | `main` (direct) |
| **Live / Luna / OpenRouter** | **0 requests** |
| **Deploy** | **not executed** |
| **`public/sw.js` before** | `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` |
| **`public/sw.js` after** | `ca33d7deb77ed8cda09a029585ee6670a5054c08f05630405bedff3ead13844b` (restored after `pnpm build`) |

**Status:** FU4 implementation + offline verification complete. **Await independent review.** Do **not** declare Primary Output Chain PASS.

---

## 1. Changed files

| Path | Purpose |
|------|---------|
| `lib/poju/agent.ts` | No-plan collecting path: keep `composed.natural_reply_displayed` instead of whole-message equality |
| `scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | FU4-A/B/C Agent-path display-state cases |
| `docs/.../DI21-H-H5-R5-R3-PRIMARY-OUTPUT-CHAIN-FU4-DELIVERY-RECEIPT.md` | This receipt |

**Not modified:** `public/sw.js`. FU3 audit / finalizer independence retained.

---

## 2. Root cause and fix

**Root cause:** After `composeCollectingAssistantContent` correctly set `natural_reply_displayed` for combined content (natural + readiness / natural + fail-closed note), the no-effective-plan branch overwrote:

```ts
naturalReplyDisplayed = Boolean(
  m1NaturalReplyText && finalContent === m1NaturalReplyText,
);
```

Combined messages never equal the natural reply alone → false negative on `di2_natural_reply_displayed`.

**Fix:** In that branch, after content settles as the composition result, set:

```ts
naturalReplyDisplayed = Boolean(composed.natural_reply_displayed);
```

No whole-message equality, no text/keyword inference. Plan/guard paths that replace content continue to update the flag themselves. Finalizer still receives accurate states after all replacements.

---

## 3. Agent-path evidence

| Case | Result |
|------|--------|
| **FU4-A** readiness + natural | content has both; `di2_natural_reply_displayed === true`; authorized false; provenance `assistant_natural_response`; `m21_readiness_stop`; attestation signs exact content |
| **FU4-B** natural + fail-closed note | content has both; natural true; authorized false; provenance natural; no `m1_authorized_question`; attestation exact |
| **FU4-C** natural + authorized ask | both display flags true; provenance `assistant_formal_question`; audit pending→sent |

---

## 4. Display-flag regression matrix

| Final displayed content | Natural | Authorized | Provenance | Coverage |
|-------------------------|---------|------------|------------|----------|
| Natural only | true | false | `assistant_natural_response` | FU3-B / FU1 |
| Natural + readiness | true | false | `assistant_natural_response` | **FU4-A** (Agent) + FU2-B.2 |
| Natural + fail-closed note | true | false | `assistant_natural_response` | **FU4-B** (Agent) |
| Natural + authorized ask | true | true | `assistant_formal_question` | **FU4-C** (Agent) + FU3-B |
| Formal ask only | false | true | `assistant_formal_question` | FU3-B / FU1-5.2 |
| Pure readiness | false | false | `assistant_natural_response` | FU2-B.1 |
| Pure system status | false | false | `system_status` | FU2-A.* |

FU1–FU3 audit-transition + Pending Answer diagnostic preservation (FU2-C Agent path) retained.

---

## 5. FU3 receipt-tip discrepancy (documented)

| Record | SHA |
|--------|-----|
| FU3 receipt **Code SHA** | `0593389d0bbf538e4beb883160a4539abdde0653` (correct; unchanged) |
| FU3 receipt **Final HEAD** field | `5f7f9af597dc7711067d27508251bfa952a5e129` |
| Actual `origin/main` after FU3 docs stamps | `cc3d5917afcc8392d5f60bc0c7563678f7933cd5` |

One-commit documentation-stamp chase: the FU3 receipt’s Final HEAD field recorded the prior annotate tip (`5f7f9af5…`), while the stamp commit that wrote that field advanced tip to `cc3d5917…`. Historical code SHA was not rewritten. This FU4 baseline is the actual tip `cc3d5917…`.

---

## 6. Verification

### Executed

| Check | Command | Result |
|-------|---------|--------|
| Chain + FU1–FU4 | `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-output-chain-repair-offline.ts` | **34 passed, 0 failed** |
| H5-R5-R3 primary-owned | `pnpm exec tsx scripts/test-di21-h-h5-r5-r3-primary-owned-investigation-path-offline.ts` | **28 passed, 0 failed** |
| DI21-C | `pnpm exec tsx scripts/test-di21-c-personal-feature-analysis.ts` | **26 passed, 0 failed** |
| `tsc --noEmit` | `pnpm exec tsc --noEmit` | **exit 0** |
| `pnpm build` | `pnpm build` | **exit 0**; `public/sw.js` restored |
| `git diff --check` | scoped FU4 files | **exit 0** (CRLF warnings only) |
| Live / deploy | — | **not executed** |

---

## 7. STOP

Await independent FU4 review. Offline green ≠ live Primary PASS. Do not start another stage.
