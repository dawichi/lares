/**
 * Secret scan (Q-017). Rules, scope and limits: docs/security/secret-scan.md.
 * Pure and line-based, so the same rules run on a file about to be written (pre-write hook)
 * and on the lines a staged diff adds (Git pre-commit). Findings never contain the secret.
 */

export const SECRET_RULES = {
  "secret.private-key": "A private key header",
  "secret.token": "An issuer-prefixed credential (API token, access key, JWT)",
  "secret.iban": "A full IBAN (country, length and mod-97 checksum verified)",
  "secret.card-number": "A full payment card number (Luhn, issuer prefix and length verified)",
  "secret.password-assignment": "A password, PIN or API key written as `key: value`",
} as const;

export type SecretRule = keyof typeof SECRET_RULES;

export interface SecretFinding {
  readonly rule: SecretRule;
  /** Vault-relative path. */
  readonly path: string;
  /** 1-based line and column. */
  readonly line: number;
  readonly column: number;
  /** A redacted hint, e.g. `ES•• (24 characters)`. Never the value. */
  readonly hint: string;
}

interface Match {
  readonly rule: SecretRule;
  readonly start: number;
  readonly end: number;
  /** The value to describe in the hint. */
  readonly value: string;
}

const ALL_RULES: readonly SecretRule[] = Object.keys(SECRET_RULES) as SecretRule[];
const CREDENTIAL_RULES: readonly SecretRule[] = ["secret.private-key", "secret.token"];

/** Which rules apply to a vault-relative path (see "Where the rules apply"). */
export function rulesForPath(path: string): readonly SecretRule[] {
  if (path.startsWith(".lares/app/") || path.startsWith(".git/")) return [];
  if (path.startsWith("sources/")) return CREDENTIAL_RULES;
  return ALL_RULES;
}

// ---- private keys and tokens -------------------------------------------------------------

const PRIVATE_KEY = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;

const B = "(?<![A-Za-z0-9_-])"; // token start boundary
const E = "(?![A-Za-z0-9_-])"; // token end boundary
const TOKENS: readonly RegExp[] = [
  `gh[pousr]_[A-Za-z0-9]{36,255}`,
  `github_pat_[A-Za-z0-9_]{82}`,
  `glpat-[A-Za-z0-9_-]{20,}`,
  `sk-ant-[A-Za-z0-9_-]{32,}`,
  `sk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}`,
  `(?:AKIA|ASIA)[0-9A-Z]{16}`,
  `xox[abposr]-[A-Za-z0-9-]{10,}`,
  `(?:sk|rk)_live_[A-Za-z0-9]{20,}`,
  `AIza[0-9A-Za-z_-]{35}`,
  `npm_[A-Za-z0-9]{36}`,
  `eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}`,
].map((source) => new RegExp(`${B}${source}${E}`, "g"));

// ---- IBAN ----------------------------------------------------------------------------------

/** IBAN lengths by country (ISO 13616 registry). */
// biome-ignore format: a dense table is easier to check against the registry
const IBAN_LENGTHS: Readonly<Record<string, number>> = {
  AD: 24, AE: 23, AL: 28, AT: 20, AZ: 28, BA: 20, BE: 16, BG: 22, BH: 22, BR: 29, BY: 28, CH: 21, CR: 22,
  CY: 28, CZ: 24, DE: 22, DK: 18, DO: 28, EE: 20, EG: 29, ES: 24, FI: 18, FO: 18, FR: 27, GB: 22, GE: 22,
  GI: 23, GL: 18, GR: 27, GT: 28, HR: 21, HU: 28, IE: 22, IL: 23, IQ: 23, IS: 26, IT: 27, JO: 30, KW: 30,
  KZ: 20, LB: 28, LC: 32, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MR: 27, MT: 31,
  MU: 30, NL: 18, NO: 15, PK: 24, PL: 28, PS: 29, PT: 25, QA: 29, RO: 24, RS: 22, SA: 24, SC: 31, SE: 24,
  SI: 19, SK: 24, SM: 27, ST: 25, SV: 28, TL: 23, TN: 24, TR: 26, UA: 29, VA: 22, VG: 24, XK: 20,
};

const IBAN_CANDIDATE = /(?<![A-Za-z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{1,4})+/g;

function ibanChecksumOk(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const value = Number.parseInt(ch, 36);
    remainder = value < 10 ? (remainder * 10 + value) % 97 : (remainder * 100 + value) % 97;
  }
  return remainder === 1;
}

function findIbans(line: string): Match[] {
  const matches: Match[] = [];
  for (const m of line.matchAll(IBAN_CANDIDATE)) {
    const length = IBAN_LENGTHS[m[0].slice(0, 2)];
    if (length === undefined) continue;
    // Take whole space-separated groups until the country's length is reached exactly.
    let compact = "";
    let consumed = 0;
    for (const group of m[0].split(" ")) {
      if (compact.length >= length) break;
      compact += group;
      consumed += group.length + (consumed === 0 ? 0 : 1);
    }
    const end = m.index + consumed;
    const next = line.charAt(end);
    if (compact.length !== length || /[A-Za-z0-9]/.test(next) || !ibanChecksumOk(compact)) continue;
    matches.push({ rule: "secret.iban", start: m.index, end, value: compact });
  }
  return matches;
}

// ---- payment cards -------------------------------------------------------------------------

/** A run of digit groups joined by single spaces or dashes, with no digit right before or after it. */
const DIGIT_RUN = /(?<![\d])\d+(?:[ -]\d+)*(?![\d])/g;
const MIN_CARD = 13;
const MAX_CARD = 19;
/** Inside a longer run, a card is printed in groups of 3 to 6 digits (4-4-4-4, 4-6-5, 4-4-4-4-3). */
const MIN_CARD_GROUP = 3;

const ISSUERS: readonly { readonly prefix: RegExp; readonly lengths: readonly number[] }[] = [
  { prefix: /^4/, lengths: [13, 16, 19] }, // Visa
  { prefix: /^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)/, lengths: [16] }, // Mastercard
  { prefix: /^3[47]/, lengths: [15] }, // American Express
  { prefix: /^(6011|65|64[4-9])/, lengths: [16, 17, 18, 19] }, // Discover
  { prefix: /^35(2[89]|[3-8]\d)/, lengths: [16, 17, 18, 19] }, // JCB
  { prefix: /^62/, lengths: [16, 17, 18, 19] }, // UnionPay
  { prefix: /^3(0[0-5]|[68])/, lengths: [14] }, // Diners Club
];

function luhnOk(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits.charAt(digits.length - 1 - i));
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

function cardAt(digits: string): boolean {
  const issuer = ISSUERS.find((i) => i.prefix.test(digits) && i.lengths.includes(digits.length));
  return issuer !== undefined && luhnOk(digits);
}

/**
 * Cards in a line. A whole run of digit groups is checked first, in any grouping. A run that is not one card may
 * still hold one next to another number (a reference before it, an expiry after it): then each window of whole
 * groups of at least three digits is checked, longest first, and the windows found do not overlap.
 */
function findCards(line: string): Match[] {
  const matches: Match[] = [];
  for (const m of line.matchAll(DIGIT_RUN)) {
    const whole = m[0].replace(/[ -]/g, "");
    if (whole.length >= MIN_CARD && whole.length <= MAX_CARD && cardAt(whole)) {
      matches.push({ rule: "secret.card-number", start: m.index, end: m.index + m[0].length, value: whole });
      continue;
    }
    const groups: { start: number; end: number; digits: string }[] = [];
    for (const g of m[0].matchAll(/\d+/g)) {
      groups.push({ start: m.index + g.index, end: m.index + g.index + g[0].length, digits: g[0] });
    }
    if (groups.length < 2) continue;
    let from = 0;
    while (from < groups.length) {
      let found = -1;
      let digits = "";
      for (let to = from; to < groups.length; to++) {
        const group = groups[to] as (typeof groups)[number];
        if (group.digits.length < MIN_CARD_GROUP) break;
        digits += group.digits;
        if (digits.length > MAX_CARD) break;
        if (digits.length >= MIN_CARD && !(from === 0 && to === groups.length - 1) && cardAt(digits)) found = to;
      }
      if (found === -1) {
        from++;
        continue;
      }
      const first = groups[from] as (typeof groups)[number];
      const last = groups[found] as (typeof groups)[number];
      const value = groups
        .slice(from, found + 1)
        .map((g) => g.digits)
        .join("");
      matches.push({ rule: "secret.card-number", start: first.start, end: last.end, value });
      from = found + 1;
    }
  }
  return matches;
}

// ---- password assignments ------------------------------------------------------------------

const KEY =
  /(?<![A-Za-z0-9])(?:pass(?:word|wd|phrase|code)|pwd|secret|api[ _-]?key|access[ _-]?token|auth[ _-]?token|client[ _-]?secret)(?![A-Za-z0-9])["']?[ \t]*[:=][ \t]*(.*)$/gi;
const PIN = /(?<![A-Za-z0-9])pin(?![A-Za-z0-9])["']?[ \t]*[:=][ \t]*["']?(\d{4,8})["']?(?![\d])/gi;
const REFERENCE =
  /^(?:[*•x]+|<.*>|\[.*\]|\(.*\)|\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|env:.*|tbd|todo|none|null|nil|n\/a|redacted|changeme|true|false|yes|no)$/i;

function characterClasses(value: string): number {
  return [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(value)).length;
}

function findAssignments(line: string): Match[] {
  const matches: Match[] = [];
  for (const m of line.matchAll(KEY)) {
    const raw = m[1] ?? "";
    const value = raw
      .trim()
      .replace(/[,;]+$/, "")
      .replace(/^(["'`])(.*)\1$/, "$2");
    if (value.length < 6 || /\s/.test(value) || REFERENCE.test(value)) continue;
    if (value.includes("://") || /^(?:\/|~\/|\.\.?\/)/.test(value)) continue;
    if (characterClasses(value) < 2) continue;
    const start = m.index + m[0].length - raw.length + raw.indexOf(value.charAt(0));
    matches.push({ rule: "secret.password-assignment", start, end: start + value.length, value });
  }
  for (const m of line.matchAll(PIN)) {
    const value = m[1] ?? "";
    const start = m.index + m[0].indexOf(value);
    matches.push({ rule: "secret.password-assignment", start, end: start + value.length, value });
  }
  return matches;
}

// ---- scanning ------------------------------------------------------------------------------

function hint(match: Match): string {
  const length = `${match.value.length} characters`;
  return match.rule === "secret.password-assignment" ? `•• (${length})` : `${match.value.slice(0, 2)}•• (${length})`;
}

function scanLine(line: string, rules: ReadonlySet<SecretRule>): Match[] {
  const found: Match[] = [];
  if (rules.has("secret.private-key")) {
    for (const m of line.matchAll(PRIVATE_KEY))
      found.push({ rule: "secret.private-key", start: m.index, end: m.index + m[0].length, value: m[0] });
  }
  if (rules.has("secret.token")) {
    for (const re of TOKENS)
      for (const m of line.matchAll(re))
        found.push({ rule: "secret.token", start: m.index, end: m.index + m[0].length, value: m[0] });
  }
  if (rules.has("secret.iban")) found.push(...findIbans(line));
  if (rules.has("secret.card-number")) found.push(...findCards(line));
  if (rules.has("secret.password-assignment")) found.push(...findAssignments(line));
  // One finding per overlapping span of the same rule (e.g. `sk-ant-…` also matches `sk-…`).
  found.sort((a, b) => a.start - b.start || b.end - a.end);
  return found.filter(
    (m, i) => !found.slice(0, i).some((o) => o.rule === m.rule && o.start <= m.start && m.start < o.end),
  );
}

/** Scans selected lines (e.g. the lines a diff adds) of the file at `path`. */
export function scanLines(
  path: string,
  lines: readonly { readonly line: number; readonly text: string }[],
): SecretFinding[] {
  const rules = new Set(rulesForPath(path));
  if (rules.size === 0) return [];
  const findings: SecretFinding[] = [];
  for (const { line, text } of lines) {
    if (text.includes("\0")) return [];
    for (const match of scanLine(text, rules)) {
      findings.push({ rule: match.rule, path, line, column: match.start + 1, hint: hint(match) });
    }
  }
  return findings;
}

/** Scans a whole text about to be written to `path`. Binary content (a NUL byte) is not scanned. */
export function scanText(path: string, text: string): SecretFinding[] {
  if (text.includes("\0")) return [];
  return scanLines(
    path,
    text.split(/\r\n|\r|\n/).map((t, i) => ({ line: i + 1, text: t })),
  );
}
