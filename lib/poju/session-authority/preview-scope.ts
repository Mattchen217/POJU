import {getServerUser} from "../../auth/supabase-server";
import {durableKv} from "../../kv/client";
import "server-only";
import { signAuthorityDomain } from "../decision-authority/server/signing";

export async function previewScope(req: Request): Promise<string | undefined> {
  // The Vercel deployment URL is not the site's public custom domain.
  const host = "www.easternos.com";
  const origin = "https://" + host;
  if (process.env.VERCEL_ENV !== "production" || new URL(req.url).origin !== origin ||
      req.headers.get("origin") !== origin) return;
  const user = await getServerUser();
  if (!user?.id) return;
  const { MemoryKv } = await import("../../kv/memory-kv");
  if (durableKv() instanceof MemoryKv) throw new Error("preview_durable_store_required");
  return signAuthorityDomain("poju-preview-account-v1", JSON.stringify([host, user.id]));
}
