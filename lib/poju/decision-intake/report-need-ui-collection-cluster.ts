/**
 * Client-safe Need → collection_cluster lookup for Decision Understanding UI.
 * Derived from Report Information Needs SSOT — no label/keyword classification.
 */

import {
  REPORT_INFORMATION_NEEDS,
  reportInformationNeedById,
  type ReportCollectionCluster,
} from "./report-information-needs.v1";

/** First SSOT Need that owns each DIR (stable catalog order). */
const DIR_ID_TO_COLLECTION_CLUSTER: ReadonlyMap<string, ReportCollectionCluster> =
  (() => {
    const map = new Map<string, ReportCollectionCluster>();
    for (const need of REPORT_INFORMATION_NEEDS) {
      for (const dirId of need.dir_ids) {
        if (!map.has(dirId)) map.set(dirId, need.collection_cluster);
      }
    }
    return map;
  })();

/**
 * Resolve collection_cluster by exact need_id, else by exact dir_id ownership.
 * Returns null when no SSOT match (caller uses neutral face fallback).
 */
export function resolveUiCollectionCluster(input: {
  need_id?: string | null;
  dir_id?: string | null;
}): ReportCollectionCluster | null {
  const needId = input.need_id?.trim();
  if (needId) {
    const need = reportInformationNeedById(needId);
    if (need) return need.collection_cluster;
  }
  const dirId = input.dir_id?.trim();
  if (dirId) {
    return DIR_ID_TO_COLLECTION_CLUSTER.get(dirId) ?? null;
  }
  return null;
}

export type { ReportCollectionCluster };
