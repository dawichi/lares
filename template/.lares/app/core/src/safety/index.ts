export { classifyFde, type FdeProbe, type FdeStatus, fdeFinding, type LinuxMount, parseFindmnt } from "./fde.ts";
export { SAFETY_CODES, type SafetyCode, type SafetyFinding, safetyFinding } from "./findings.ts";
export { ancestors, isWithin, normalizeAbsolute, type Platform } from "./paths.ts";
export { changedSources, isProtectedSource } from "./sources.ts";
export {
  classifySyncedLocation,
  NEXTCLOUD_JOURNAL,
  SYNC_MARKERS,
  type SyncFinding,
  type SyncProbe,
} from "./synced.ts";
