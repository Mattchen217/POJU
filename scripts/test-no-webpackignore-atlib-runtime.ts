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
assertNoWebpackIgnoreAtLib("lib/poju/decision-intake/clarification-claim-cas.ts");

// session-manager intentionally webpackIgnores lifecycle for client pages
// (archive → session-manager must not pull node:crypto). That Node create
// branch is tests/SSR-only; browsers use /api/poju/session.
{
  const src = read("lib/poju/session-manager.ts");
  assert.match(src, /webpackIgnore:\s*true/);
  assert.match(src, /session-authority\/lifecycle/);
}

// agent must not import clarification-claim-cas (use bridge); may still
// webpackIgnore attestation (try/catch soft-fail).
{
  const src = read("lib/poju/agent.ts");
  assert.equal(
    /from ["']@\/lib\/poju\/decision-intake\/clarification-claim-cas["']/.test(src) ||
      /import\(\s*["']@\/lib\/poju\/decision-intake\/clarification-claim-cas["']\s*\)/.test(src),
    false,
    "agent must not import clarification-claim-cas module",
  );
  assert.match(src, /clarification-cas-bridge/);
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
