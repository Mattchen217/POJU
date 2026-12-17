/**
 * v4.0 计算引擎入口（Batch1 Task 2.2）
 * 当前导出：M6 方位（Syncro 浏览模式）。其余模块在接入 shunshi-bazi-core 后扩展。
 */
export {
  calculateDirections,
  getHourBranchFromDate,
  getNextShichenBoundary,
} from "./modules/m6-directions";
export { calculateProfile } from "./profile";
export { approximateYongShenFromBirthYear } from "./yong-shen-placeholder";
export {
  buildProfileStructured,
  extractStrengthFromShunshiChart,
  genderLabelKey,
} from "./build-profile-structured";
export { getLifeStage, getLifeStageI18nKey } from "./chang-sheng";
export { computeYongshenAnalysis, yongshenToDiagnosisElements } from "./yongshen-heuristic";
export { inferPatternHeuristic } from "./pattern-heuristic";
export {
  resolveProfilePatternSelection,
  isGenericDiagnosisPattern,
} from "./pattern-authority";
export {
  buildPartnerArchetypeHints,
  formatPartnerArchetypeHintsForInventory,
} from "./partner-archetype-hints";
export type { PatternHeuristic } from "./pattern-heuristic";
export type { ResolvedProfilePattern } from "./pattern-authority";
export type { PartnerArchetypeHint } from "./partner-archetype-hints";
export type { YongshenAnalysis } from "./yongshen-heuristic";
export type { BaziEnrichment, ProfileStructured, PillarDetail } from "./build-profile-structured";
export type {
  Direction8,
  DirectionRating,
  DirectionRatingLevel,
  DirectionsOutput,
  FiveElement,
  YongShenOutput,
} from "./types";
export {
  buildMetaphysicsPack,
  buildMetaphysicsPackFromProfile,
  buildMetaphysicsPackFromProfileWithRaw,
  buildYongShenOutputForM6,
  favorableHours,
  normalizeElementScores,
  nobleDirection,
} from "./metaphysics-pack";
export type { MetaphysicsPack } from "./metaphysics-pack";
