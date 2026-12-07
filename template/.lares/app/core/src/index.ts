/**
 * Lares core: pure parse, validate and snapshot functions.
 *
 * This package MUST stay runtime-agnostic (ADR 0007): no Bun, Node, DOM or
 * Tauri APIs. I/O is provided by the edges through ports.
 */

/** Version of the core contract implementation. Bumped with repository releases. */
export const CORE_VERSION = "0.0.0";
