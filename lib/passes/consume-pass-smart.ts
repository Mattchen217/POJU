/**
 * Prefer duo household shared pool for pivot spends when user is a seat member;
 * otherwise legacy per-user consume.
 */

import { assertAndConsumePass, type ConsumePassResult } from "@/lib/passes/consume-pass";
import {
  consumeHouseholdPass,
  findHouseholdForUser,
} from "@/lib/passes/household";
import type { PassProduct } from "@/lib/passes/types";

export type ConsumePassSmartResult = ConsumePassResult & {
  via?: "household" | "user";
  /**
   * DI21-E-FU5 — durable pool classification for unlock receipts.
   * `household_shared` only when consume_household_pass spent the shared pool.
   * Personal flex fallback through the household RPC is still `personal`.
   */
  debitPool?: "personal" | "household_shared";
  householdId?: string | null;
};

export async function consumePassSmart(params: {
  userId: string;
  product: PassProduct;
  refId: string;
  description?: string;
}): Promise<ConsumePassSmartResult> {
  // Joint refs always go through household (even if already charged).
  const isJointRef = params.refId.startsWith("joint:");

  if (params.product === "pivot" || isJointRef) {
    const hh = await findHouseholdForUser(params.userId);
    if (hh && (hh.status === "active" || hh.status === "pending_partner")) {
      // Solo pivot for household members also uses shared pool when active+full
      // or pending (seat A alone can still solo from shared).
      const hhResult = await consumeHouseholdPass({
        householdId: hh.id,
        userId: params.userId,
        product: params.product,
        refId: params.refId,
        description: params.description,
      });
      if (hhResult.ok) {
        const sharedPool = hhResult.passSource === "household";
        return {
          ok: true,
          reason: hhResult.reason,
          balanceAfter: hhResult.balanceAfter,
          passSource: hhResult.passSource === "flex" ? "flex" : "sub",
          via: "household",
          debitPool: sharedPool ? "household_shared" : "personal",
          householdId: sharedPool ? hh.id : null,
        };
      }
      // Joint and solo: fall through to personal flex when shared pool is empty.
      if (hhResult.reason === "rpc_error") {
        return {
          ok: false,
          reason: hhResult.reason ?? "insufficient_balance",
          via: "household",
          debitPool: "personal",
          householdId: null,
        };
      }
      // admin_unconfigured from household must not look like a shared debit.
      if (hhResult.reason === "admin_unconfigured") {
        return {
          ok: true,
          reason: "admin_unconfigured",
          via: "household",
          debitPool: "personal",
          householdId: null,
        };
      }
    }
  }

  const userResult = await assertAndConsumePass(params);
  return {
    ...userResult,
    via: "user",
    debitPool: "personal",
    householdId: null,
  };
}
