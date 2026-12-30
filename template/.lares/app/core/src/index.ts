/**
 * Lares core: pure parse, validate and snapshot functions.
 *
 * This package MUST stay runtime-agnostic (ADR 0007): no Bun, Node, DOM or
 * Tauri APIs. I/O is provided by the edges through ports.
 */

export {
  type Agenda,
  type AgendaItem,
  type AgendaQuery,
  agenda,
  agendaRecords,
  kanban,
  occurrences,
} from "./agenda.ts";
export {
  AGENDA_KEY,
  type AgendaSource,
  jsonSchemaAgenda,
  RECURRENCES,
  RESERVED_SCHEMA_NAMES,
  type Recurrence,
  readAnnotation,
  reservedNameCollisions,
  TIME_PATTERN,
} from "./agenda-annotation.ts";
export {
  addBackupTarget,
  BACKEND_AUTH_HINT,
  BACKUP_CODES,
  BACKUP_DESCRIPTION_MAX,
  BACKUP_EXCLUDES,
  BACKUP_MODES,
  BACKUP_STATUS_PATH,
  BACKUP_THRESHOLDS,
  type BackupCode,
  type BackupConfigResult,
  type BackupFinding,
  type BackupMode,
  type BackupStatus,
  type BackupTarget,
  backupDescriptionProblem,
  backupFindings,
  bindTargetStatus,
  CHECK_SUBSET,
  compareRestore,
  credentialAccount,
  EMPTY_STATUS,
  inlineCredential,
  isBackupExcluded,
  isRemoteRepository,
  isTargetName,
  legacyCredentialAccount,
  MIN_RESTIC_VERSION,
  maintenanceDue,
  NO_BACKUP_PHRASE,
  parseBackupConfig,
  parseBackupStatus,
  RETENTION,
  type RestoreComparison,
  resticExcludeArgs,
  serializeBackupStatus,
  setBackupMode,
  shortHash,
  type TargetStatus,
  type TreeEntry,
  targetStatus,
  updateTargetStatus,
  verifyDue,
} from "./backup.ts";
export {
  launchdDefinition,
  launchdLabel,
  parseTimeOfDay,
  RUN_ARGS,
  type ScheduleDefinition,
  type ScheduleFile,
  type ScheduleInput,
  type SchedulerKind,
  scheduleFileKey,
  scheduleWorkingDirectory,
  systemdDefinition,
  systemdPathProblem,
  systemdUnitName,
  taskSchedulerDefinition,
  taskSchedulerName,
} from "./backup-schedule.ts";
export { analyzeBash, type BashContext, type BashDecision, tokenize } from "./bash-policy.ts";
export { type CsvParseResult, type CsvRecord, type CsvTable, parseCsv, readCsvTable } from "./csv.ts";
export {
  type DashboardConfigResult,
  type DashboardUi,
  type DashboardUiResult,
  DEFAULT_DASHBOARD_ALLOW,
  parseDashboardConfig,
  parseDashboardUi,
} from "./dashboard.ts";
export { isValidDate, isValidDateTime, isValidYear, isValidYearMonth } from "./dates.ts";
export { compareDecimal, type Decimal, formatDecimal, parseDecimal } from "./decimal.ts";
export { CORE_DERIVATIONS, cellJson, type Derivation, type DeriveContext, derive } from "./derive.ts";
export { type AddedLines, parseAddedLines, unquoteGitPath } from "./diff.ts";
export { type ParsedMarkdown, parseMarkdown } from "./frontmatter.ts";
/** Version of the core contract implementation. Bumped with repository releases. */
export { appDisplayName, validAppName } from "./identity.ts";
export { type DataIssue, ISSUE_CODES, type IssueCode, type IssueSeverity, issue } from "./issues.ts";
export { type CompiledSchema, type CompileResult, compileJsonSchema, type SchemaViolation } from "./json-schema.ts";
export {
  BUILD_OUTPUT_DIRS,
  buildLock,
  CUSTOM_PATH,
  checkIntegrity,
  customizedPaths,
  EXECUTABLE_ROOTS,
  hashFile,
  type IntegrityInput,
  isExecutablePath,
  isInstalledOrBuilt,
  isLockable,
  LOCK_PATH,
  normalizeForHash,
  parseLock,
  type Sha256,
  serializeLock,
  type UpstreamLock,
  type UpstreamRef,
} from "./lock.ts";
export {
  fillTemplate,
  type InstallPlan,
  type PlannedFile,
  type PlanResult,
  planModuleInstall,
  skillName,
} from "./module-install.ts";
export {
  checkInstalledModules,
  loadModules,
  MODULES_ROOT,
  type ModuleManifest,
  type ModuleProvides,
  moduleFromYaml,
  moduleManifestPath,
  moduleOf,
} from "./modules.ts";
export { checkRegistries, type RegistryCheck } from "./registry-check.ts";
export { type ParsedTable, parseFirstTable, splitTableLine, type TableRow } from "./registry-table.ts";
export * from "./safety/index.ts";
export { type DatasetDeclaration, loadSchemas, SCHEMA_ROOT, type SchemaSet } from "./schemas.ts";
export { rulesForPath, SECRET_RULES, type SecretFinding, type SecretRule, scanLines, scanText } from "./secrets.ts";
export { compareVersions, satisfies } from "./semver.ts";
export * from "./sidebar.ts";
export {
  buildSnapshot,
  type DatasetRecord,
  type DatasetRow,
  isContentFile,
  MANIFEST_PATH,
  type NoteRecord,
  type RegistryRecord,
  type VaultSnapshot,
} from "./snapshot.ts";
export {
  type CellValue,
  castValue,
  checkConstraints,
  compareValues,
  type DatasetResource,
  FIELD_TYPES,
  type FieldDescriptor,
  type FieldType,
  type ForeignKey,
  parseResourceDescriptor,
  RESOURCE_DESCRIPTOR_SCHEMA,
  type TableSchema,
} from "./table-schema.ts";
export { normalizeText } from "./text.ts";
export { daysBetween, type IsoDate, type TodayItem, type TodayReport, today } from "./today.ts";
export { dateInZone, type VaultDay, vaultDay } from "./vault-day.ts";
export {
  type PathResult,
  type PathStyle,
  relativeToVault,
  toVaultPath,
  type VaultPath,
  vaultPath,
} from "./vault-path.ts";
export {
  isRelevantFile,
  readVaultFiles,
  type UnreadableFile,
  unreadableFiles,
  VaultFiles,
  type VaultReader,
} from "./vault-reader.ts";
export {
  type BoardSpec,
  type ChartRow,
  type FilterCondition,
  FORBIDDEN_CHART_KEYS,
  isViewFile,
  readViews,
  type StatSpec,
  type StatTile,
  type TableSpec,
  type ValueFormat,
  VIEW_KINDS,
  VIEWS_ROOT,
  type ViewKind,
  type ViewPlacement,
  type ViewRecord,
  type ViewRecordRow,
  type ViewSource,
  viewFields,
  viewRecords,
  viewRows,
} from "./views.ts";
export {
  parseYamlMapping,
  stringifyYamlMapping,
  updateManifestVersions,
  type YamlMappingResult,
} from "./yaml-file.ts";
export const CORE_VERSION = "0.7.0";
export { AREA_ICONS } from "./area-identity.ts";
export * from "./area-order.ts";
export * from "./area-pages.ts";
export * from "./area-tabs.ts";
export * from "./brain-settings.ts";
export {
  contextEntries,
  type Entry as ContextEntry,
  findContext,
  type UnreadableDataset,
  unreadableDatasets,
  visiblePath,
  withheld,
} from "./context.ts";
export {
  type CustomizationPrompt,
  customizationPrompt,
  type ItemAction,
  itemReference,
  namedPaths,
  type PromptTarget,
} from "./customize.ts";
export { divideDecimal, formatFixed, negateDecimal, sumDecimals, ZERO } from "./decimal.ts";
export * from "./external-links.ts";
export * from "./finance-ledger.ts";
export * from "./import-mapping.ts";
export * from "./preferences.ts";
export * from "./status-history.ts";
export * from "./vault-use.ts";
export { VIEW_FORMAT, VIEW_GUIDE } from "./view-guide.ts";
export * from "./view-kinds.ts";
export { noteFieldValue, noteFolder, viewableNote } from "./view-notes.ts";
export {
  MAX_STAT_TILES,
  MAX_VIEW_BADGE,
  type NotesSource,
  STAT_AGGREGATES,
  STAT_TONES,
  type StatAggregate,
  type StatTone,
  statSpecProblems,
  type ViewRow,
  type ViewSourceHealth,
  type ViewSources,
  type ViewValue,
  viewSourceHealth,
  viewSourceName,
} from "./views.ts";
