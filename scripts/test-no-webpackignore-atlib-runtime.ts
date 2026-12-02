/**
 * Guard: webpackIgnore + `@/lib/...` becomes a native Node import on Vercel
 * and fails with `Cannot find package '@/lib'`.
 *
 * Critical crash paths (chat turn / intake / session create / CAS) must not
 * use that pattern. Attestation loaders may still soft-fail in try/catch until
 * signing is migrated off node:crypto for shared graphs.
 *
 *   pnpm exec tsx scripts/test-no-webpackignore-atlib-runtime.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function read(rel: string): string {
  return readFileSync(join(root, rel), "utf8");
}

function assertNoWebpackIgnoreAtLib(rel: string): void {
  const src = read(rel);
  const re =
    /webpackIgnore:\s*true[\s\S]{0,160}?["']@\/lib\/[^"']+["']/g;
  assert.equal(
    re.test(src),
    false,
    `${rel} still has webpackIgnore + @/lib (breaks Vercel Node)`,
  );
}

assertNoWebpackIgnoreAtLib("lib/poju/session-authority/chat.ts");
assertNoWebpackIgnoreAtLib("lib/llm/poju-llm.ts");
assertNoWebpackIgnoreAtLib("lib/poju/session-manager.ts");
assertNoWebpackIgnoreAtLib("lib/poju/decision-intake/clarification-claim-cas.ts");

// agent may still webpackIgnore attestation (try/catch soft-fail), but must
// not webpackIgnore clarification CAS anymore.
{
  const src = read("lib/poju/agent.ts");
  assert.equal(
    /webpackIgnore:\s*true[\s\S]{0,160}?clarification-claim-cas/.test(src),
    false,
    "agent must not webpackIgnore clarification-claim-cas",
  );
  assert.equal(
    /webpackIgnore:\s*true[\s\S]{0,160}?intake-guard/.test(src),
    false,
  );
}

const chatSrc = read("lib/poju/session-authority/chat.ts");
assert.match(
  chatSrc,
  /await import\(["']@\/lib\/poju\/decision-intake\/clarification-claim-cas["']\)/,
);
assert.equal(
  /webpackIgnore:\s*true[\s\S]{0,160}?clarification-claim-cas/.test(chatSrc),
  false,
  "chat must not webpackIgnore clarification-claim-cas",
);

const llmSrc = read("lib/llm/poju-llm.ts");
assert.match(llmSrc, /intake-guard-impl/);
assert.doesNotMatch(llmSrc, /webpackIgnore:\s*true/);

console.log("PASS crash-path @/lib webpackIgnore guards");
