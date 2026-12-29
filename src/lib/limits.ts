/**
 * Storage caps for Neon. Neither scanner stores raw HTML or full pages: only extracted plain text, capped here.
 * Every write path for scraped / emailed content goes through clampText.
 */
export const LIMITS = {
  title: 300,
  summary: 2_000,
  rawText: 8_000, // Deal.rawText: listing card + top of the detail page (website) or the email body (promoted)
  bodyText: 20_000, // EmailDeal.bodyText / VpEmailDeal.bodyText: the whole message as text, before any footer stripping
  snippet: 300,
  parsedJson: 8_000,
  digestJson: 8_000, // EmailDeal.digestJson: a dealbook's itemized listings
  newTitlesPerSource: 50, // RefreshLog.details
} as const;

const HTML_RE = /<(?:!doctype|html|head|body|div|span|p|br|table|tr|td|a|img|style|script)\b[^>]*>/i;

/** Plain text only, capped. Anything that still looks like markup is reduced to its text first. */
export function clampText(s: string | null | undefined, max: number): string | null {
  if (s == null) return null;
  let t = s;
  if (HTML_RE.test(t)) {
    t = t
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n");
  }
  t = t.trim();
  return t ? t.slice(0, max) : null;
}

/** JSON for a flat object of parsed fields, shrinking long strings until it fits the cap. */
export function cappedJson(obj: Record<string, unknown>, max: number = LIMITS.parsedJson): string {
  let json = JSON.stringify(obj);
  for (const per of [1_000, 300, 100]) {
    if (json.length <= max) break;
    json = JSON.stringify(Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, typeof v === "string" ? v.slice(0, per) : v])));
  }
  return json.length <= max ? json : "{}"; // only reachable with pathological input — never store truncated JSON
}

/** Makes a string safe for Prisma / Postgres: no NULs or control chars, no lone surrogates, no malformed \x / \u escapes or trailing backslashes. */
export function sanitizeText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/\\x(?![0-9a-fA-F]{2})/g, "x")
    .replace(/\\u(?![0-9a-fA-F]{4})/g, "u")
    .replace(/\\+$/, "");
}

/** sanitizeText over every string in a (JSON-like) value — use before JSON.stringify so stored JSON stays valid. */
export function sanitizeDeep<T>(v: T): T {
  if (typeof v === "string") return sanitizeText(v) as T;
  if (Array.isArray(v)) return v.map(sanitizeDeep) as T;
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sanitizeDeep(x)])) as T;
  return v;
}
