/**
 * Q&A provider routing — delegates to shared Luna Pro Azure → OpenAI lock.
 */

export {
  openRouterLunaProProviderExtras as openRouterQaProviderExtras,
  normalizeLunaProServedProvider as normalizeQaServedProvider,
  resolveLunaProProviderActual,
} from "@/lib/llm/poju-luna-pro/provider-routing";
