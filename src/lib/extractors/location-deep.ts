/** Server-only: pull location text out of attached PDFs and linked listing pages when the body itself has none. */
import { inflateSync } from "node:zlib";
import { extractLocation } from "../parse";
import { htmlToText } from "../email-analyze";
import { tagLocation } from "./location";

const FETCH_TIMEOUT_MS = 5_000;
const MAX_BYTES = 3_000_000;
const LOGIN_WALL = /type=["']password["']|\b(sign in|log ?in) to (view|continue|access)\b|\bmembers? only\b|\bcreate (an )?account to view\b/i;

/** Text of the first `pages` content streams of a PDF — a light FlateDecode + Tj/TJ reader (no PDF library). */
export function pdfText(buf: Buffer, pages = 3): string {
  const raw = buf.toString("latin1");
  const out: string[] = [];
  const rx = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m: RegExpExecArray | null;
  while ((m = rx.exec(raw)) && out.length < pages) {
    let data = Buffer.from(m[1], "latin1");
    try {
      data = inflateSync(data);
    } catch {
      /* uncompressed or not a content stream */
    }
    const s = data.toString("latin1");
    if (!/\bBT\b/.test(s)) continue;
    const parts: string[] = [];
    for (const t of s.matchAll(/\[((?:[^\]\\]|\\.)*)\]\s*TJ|\(((?:[^()\\]|\\.)*)\)\s*Tj/g)) {
      const chunk = t[1] ?? t[2] ?? "";
      parts.push(t[1] != null ? [...chunk.matchAll(/\(((?:[^()\\]|\\.)*)\)/g)].map((x) => x[1]).join("") : chunk);
    }
    const text = parts.join(" ").replace(/\\([()\\])/g, "$1").replace(/\\\d{3}/g, " ");
    if (text.trim()) out.push(text);
  }
  return out.join("\n");
}

/** Fetch a link (5 s, no login walls) and return its text — HTML converted, PDF read. */
export async function fetchLinkedText(url: string): Promise<string> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (compatible; LCP-Deal-Portal/1.0)" } });
    if (!res.ok || /log-?in|sign-?in|auth|account/i.test(new URL(res.url).pathname)) return "";
    const type = res.headers.get("content-type") ?? "";
    const buf = Buffer.from(await res.arrayBuffer()).subarray(0, MAX_BYTES);
    if (/pdf/i.test(type) || /\.pdf(\?|$)/i.test(url)) return pdfText(buf);
    const html = buf.toString("utf8");
    return LOGIN_WALL.test(html) ? "" : htmlToText(html).slice(0, 20_000);
  } catch {
    return "";
  }
}

/** First `City, ST` / region / area-code location found in the given texts, tagged "from doc". */
export function locationFromDocs(texts: string[]): { city: string | null; state: string; locationText: string; zip: string | null } | null {
  for (const t of texts) {
    if (!t.trim()) continue;
    const loc = extractLocation(t);
    if (!loc.state) continue;
    const place = loc.city ? `${loc.city}, ${loc.state}` : (loc.locationText ?? loc.state).replace(/\s*\((inferred|from doc)[^)]*\)\s*$/i, "");
    return { city: loc.city, state: loc.state, zip: loc.zip, locationText: tagLocation(place.includes(loc.state) ? place : `${place}, ${loc.state}`, "from doc") };
  }
  return null;
}

/** URLs worth opening for a location: listing / teaser / document links, never mail tracking or unsubscribe links. */
export function candidateLinks(text: string, max = 2): string[] {
  const urls = [...new Set((text.match(/https?:\/\/[^\s<>")\]]+/g) ?? []).map((u) => u.replace(/[.,;]+$/, "")))];
  const good = urls.filter((u) => !/unsubscribe|optout|preferences|track|click\.|mailto|facebook|linkedin|twitter|instagram|\.(png|jpe?g|gif)$/i.test(u));
  good.sort((a, b) => Number(/\.pdf|teaser|listing|business|opportunit|detail|cim/i.test(b)) - Number(/\.pdf|teaser|listing|business|opportunit|detail|cim/i.test(a)));
  return good.slice(0, max);
}
