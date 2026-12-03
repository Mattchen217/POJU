/** Wider camera so the circular analyzing particles fit on mobile without square clipping. */
export const PREPARING_ANALYZING_ZOOM = 0.52;

/** Minimum Spline analyzing scene duration (fresh LLM base analysis). */
export const PREPARING_MIN_SPLINE_MS = 5000;

/**
 * Selecting an existing birth profile (cached base analysis / portrait).
 * Shorter than first-time prep — still a beat, not a flash.
 */
export const PREPARING_MIN_SPLINE_CACHE_MS = 3_000;

/**
 * First-time birth entry / fresh matrix prep — forced wait before portrait.
 * Keep at 10s even when compute finishes early.
 */
export const PREVIEW_MATRIX_MIN_PREP_MS = 10_000;

export async function waitRemainingMinSpline(startedAt: number, minMs: number): Promise<void> {
  const remaining = minMs - (Date.now() - startedAt);
  if (remaining > 0) {
    await new Promise((r) => setTimeout(r, remaining));
  }
}
