/** Deal deep-link rules: a deal's URL must be its own listing page, never a homepage or directory page. */
import { STATE_NAME_LIST } from "./criteria";

/** Query params that only track the click, never identify the listing. */
const TRACKING_PARAMS = new Set([
  "gclid", "gclsrc", "dclid", "gbraid", "wbraid", "fbclid", "msclkid", "yclid", "twclid", "ttclid", "li_fat_id", "igshid",
  "mc_cid", "mc_eid", "_ga", "_gl", "_hsenc", "_hsmi", "__hssc", "__hstc", "__hsfp", "hsctatracking", "mkt_tok", "oly_anon_id", "oly_enc_id",
  "vero_id", "vero_conv", "s_kwcid", "ef_id", "trk", "trkcampaign", "ref", "ref_src", "ref_url", "referrer", "referer", "source", "src", "via",
  "campaign", "cmpid", "cid", "sessionid", "sid", "phpsessid", "jsessionid", "aspsessionid", "spm", "share", "shared", "si", "_bta_tid", "_bta_c",
]);
const TRACKING_PREFIXES = ["utm_", "pk_", "mtm_", "matomo_", "hsa_", "_hs", "itm_", "stm_"];

export const isTracking = (k: string) => {
  const key = k.toLowerCase();
  return TRACKING_PARAMS.has(key) || TRACKING_PREFIXES.some((p) => key.startsWith(p));
};

/** Absolute http(s) URL with tracking / session params and the fragment removed; listing ID params are kept. */
export function resolveDealUrl(href: string, base?: string): string | null {
  try {
    const url = new URL(href.trim(), base);
    if (!/^https?:$/.test(url.protocol)) return null;
    for (const k of [...url.searchParams.keys()]) if (isTracking(k)) url.searchParams.delete(k);
    url.pathname = url.pathname.replace(/;jsessionid=[^/]*/i, "");
    if (!isHashRoute(url.hash)) url.hash = ""; // keep SPA listing routes ("#/listing/123")
    return url.toString();
  } catch {
    return null;
  }
}

const ID_PARAM = /^(id|id_?num|p|pid|biz|biz_?id|bid|business_?id|listing|listing_?(id|no|num|number)|lid|ln|property_?id|deal_?id|ref_?no|ref_?num|opportunity_?id|item_?id|ad_?id|post_?id)$/i;
/** "#/listing/123", "#!/business/acme-hvac" — a client-side route, not an in-page anchor. */
const isHashRoute = (hash: string) => /^#!?\/[^/?#]+/.test(hash);
const NAV = /^(about(-us)?|contact(-us)?|log-?in|sign-?in|register|sign-?up|team|our-team|blog|news)$/i;
const DIRECTORY = /^(listings?|our-listings|current-listings|exclusive-listings|business-listings|view-our-listings|businesses|businesses-for-sale(-\d)?|business-for-sale|buy-a-business|business-search|search|deals?|opportunit(y|ies)|properties|category|tag|industr(y|ies)|locations?|home|index)$/i;
const DETAIL_PARENT = /^(listings?|business(es)?|businesses-for-sale|business-for-sale|business-opportunity|deals?|opportunit(y|ies)|propert(y|ies)|biz|teasers?)$/i;
const STATES = new Set(STATE_NAME_LIST.map((s) => s.toLowerCase().replace(/\s+/g, "-")));

const parts = (u: URL) =>
  [u.pathname, isHashRoute(u.hash) ? u.hash.replace(/^#!?/, "").split("?")[0] : ""]
    .join("/")
    .split("/")
    .filter(Boolean)
    .map((s) => s.replace(/\.(aspx?|html?|php)$/i, ""));
const hasIdParam = (u: URL) => [...u.searchParams].some(([k, v]) => ID_PARAM.test(k) && v.trim() !== "");
const identity = (u: URL) => {
  const q = [...u.searchParams].filter(([k]) => !isTracking(k)).map(([k, v]) => `${k}=${v}`).sort().join("&");
  return `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "").toLowerCase()}?${q}${isHashRoute(u.hash) ? u.hash : ""}`;
};

/** Homepage, nav page, or directory page — including the source's own index URL. */
export function isShallowDealUrl(url: string, ...sourceUrls: (string | null | undefined)[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return true;
  }
  if (u.hash.startsWith("#lcp-")) return true; // old synthetic key: the index page itself
  for (const s of sourceUrls) {
    try {
      if (s && identity(new URL(s)) === identity(u)) return true;
    } catch {
      /* unparseable source URL */
    }
  }
  const segs = parts(u);
  if (!segs.length) return true;
  const last = segs[segs.length - 1];
  if (NAV.test(last) || segs.some((s) => /^(about(-us)?|contact(-us)?|log-?in|register|team|blog)$/i.test(s))) return true;
  if (hasIdParam(u)) return false;
  if (DIRECTORY.test(last) || /businesses-for-sale(-in-.+)?$/i.test(last)) return true;
  if (segs.length > 1 && (STATES.has(last.toLowerCase()) || /^page$/i.test(segs[segs.length - 2]))) return true;
  return false;
}

/** Strict deep-link check: not shallow, and carries a detail path segment, an ID, or a listing slug. */
export function isValidDealDetailUrl(url: string, sourceUrl?: string | null): boolean {
  if (isShallowDealUrl(url, sourceUrl)) return false;
  const u = new URL(url);
  if (!/^https?:$/.test(u.protocol)) return false;
  if (hasIdParam(u) || /\.pdf$/i.test(u.pathname)) return true;
  const segs = parts(u);
  const last = segs[segs.length - 1];
  if (segs.slice(0, -1).some((s) => DETAIL_PARENT.test(s))) return true;
  return segs.length >= 2 || /\d{3,}/.test(last) || last.split(/[-_]+/).filter(Boolean).length >= 3;
}

/** The site's front page (no listing path, ID or SPA route) — a deal link must never resolve to this. */
export function isBareHomepage(url: string): boolean {
  try {
    const u = new URL(url);
    return !hasIdParam(u) && !isHashRoute(u.hash) && /^\/(index(\.\w+)?|home)?\/?$/i.test(u.pathname);
  } catch {
    return true;
  }
}

/** A source URL that is only the domain (or a login page): its listings page still has to be found. */
export const isRootSourceUrl = (url: string | null | undefined) => {
  if (!url) return false;
  try {
    const u = new URL(url);
    return (!u.search && /^\/?$/.test(u.pathname)) || /\/(log-?in|sign-?in|register)/i.test(u.pathname);
  } catch {
    return false;
  }
};
