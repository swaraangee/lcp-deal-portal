/**
 * Free-text listing / teaser-email extractor. Used by the Quick Import modal and by
 * the scrapers (card text + detail pages). Pure — safe on client and server.
 */
import { classifySector, NON_CORE_REGION, normalizeState, STATE_CODES, STATE_NAME_LIST, stateFromName } from "./criteria";
import { parseMoney } from "./format";

export interface ParsedListing {
  title: string | null;
  summary: string | null;
  sector: string | null;
  subVertical: string | null;
  /** Fit weight of the keyword that classified it (Mandate & Keywords). */
  sectorWeight?: "Strong Fit" | "Partial Fit" | null;
  revenue: number | null;
  ebitda: number | null;
  cashFlow: number | null;
  askingPrice: number | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  locationText: string | null;
  brokerFirm: string | null;
  contactName: string | null;
  workPhone: string | null;
  directPhone: string | null;
  email: string | null;
  listingUrl: string | null;
}

export interface KnownFirm {
  name: string;
  domain?: string | null;
}

const MONEY = String.raw`((?:US)?\$\s?\d[\d,]*(?:\.\d+)?\s*(?:mm|m|million|mil|k|thousand|b|billion)?\b|\d[\d,]*(?:\.\d+)?\s*(?:mm|million|mil|k|thousand)\b|\d{1,3}(?:,\d{3}){2,})`;

const LABELS: Record<"revenue" | "ebitda" | "cashFlow" | "askingPrice", string[]> = {
  ebitda: [String.raw`(?:adj(?:usted)?\.?\s*|ttm\s*|normalized\s*|recast\s*)?ebitda`],
  revenue: [String.raw`(?:gross\s+|annual\s+|ttm\s+|total\s+)*(?:revenues?|sales|gross\s+receipts|top[- ]line)`],
  cashFlow: [
    String.raw`cash\s*flow`,
    String.raw`seller'?s?\s+discretionary\s+(?:earnings|income|cash\s*flow)`,
    String.raw`\bsde\b`,
    String.raw`discretionary\s+earnings`,
    String.raw`owner'?s?\s+(?:benefit|earnings|cash\s*flow)`,
    String.raw`profit\*?`,
    String.raw`net\s+income`,
    String.raw`\bincome`,
    String.raw`\bnet\b`,
  ],
  askingPrice: [
    String.raw`asking\s*(?:price)?`,
    String.raw`list(?:ed)?\s+price`,
    String.raw`purchase\s+price`,
    String.raw`offered\s+at`,
    String.raw`\bprice`,
  ],
};

function findLabeledMoney(text: string, labels: string[], exclude?: RegExp): number | null {
  for (const label of labels) {
    const rx = new RegExp(`${label}[^$\\d]{0,28}?${MONEY}`, "gi");
    let mt: RegExpExecArray | null;
    while ((mt = rx.exec(text))) {
      const pre = text.slice(Math.max(0, mt.index - 14), mt.index).toLowerCase();
      if (exclude && exclude.test(pre + mt[0].toLowerCase())) continue;
      if (/range|down\s*payment|\bmin\b|\bmax\b/.test(mt[0].toLowerCase())) continue;
      const v = parseMoney(mt[1]);
      if (v != null && v >= 1000) return v;
    }
  }
  return null;
}

/** Splits glued scraped text like "Revenue: $7.024mAdj EBITDA" → "Revenue: $7.024m Adj EBITDA". */
export function deglue(text: string): string {
  return text.replace(/\u00a0/g, " ").replace(/([a-z%)*])([A-Z])/g, "$1 $2");
}

export function extractFinancials(text: string) {
  const flat = deglue(text);
  const ebitda = findLabeledMoney(flat, LABELS.ebitda);
  const revenue = findLabeledMoney(flat, LABELS.revenue, /ebitda|per sale|sales price/);
  const cashFlow = findLabeledMoney(flat, LABELS.cashFlow, /ebitda|net revenue|net sales/);
  let askingPrice = findLabeledMoney(flat, LABELS.askingPrice, /price range|down payment/);
  // Listing cards often show a lone, unlabeled price ("$450,000") — treat it as the asking price
  if (askingPrice == null && revenue == null && ebitda == null && cashFlow == null) {
    const all = flat.match(/\$\s?\d[\d,]*(?:\.\d+)?\s*(?:mm|m|million|k)?\b/gi) ?? [];
    if (all.length === 1) askingPrice = parseMoney(all[0]);
  }
  return { revenue, ebitda, cashFlow, askingPrice };
}

const CORE_PLACE_HINTS: [RegExp, string][] = [
  [/\b(long island|nassau county|suffolk county|brooklyn|queens|manhattan|bronx|staten island|westchester|hudson valley|rockland|nyc|new york city|great neck|hauppauge|garden city)\b/i, "NY"],
  [/\b(north jersey|south jersey|central jersey|bergen county|morris county|monmouth county|essex county, nj|hudson county|middlesex county)\b/i, "NJ"],
  [/\b(fairfield county|hartford county|new haven county)\b/i, "CT"],
  [/\b(philadelphia|pittsburgh|lehigh valley|bucks county|montgomery county, pa)\b/i, "PA"],
  [/\b(boston|worcester|springfield, ma|hampden county|bristol county|middlesex county, ma)\b/i, "MA"],
];

export function extractLocation(text: string): Pick<ParsedListing, "address" | "city" | "state" | "zip" | "locationText"> {
  const out = { address: null as string | null, city: null as string | null, state: null as string | null, zip: null as string | null, locationText: null as string | null };
  const stateAlt = `(${[...STATE_CODES].join("|")})`;

  // Street address: "123 Main St, Hicksville, NY 11801"
  const addr = text.match(new RegExp(String.raw`(\d{1,6}\s+[A-Z0-9][\w.'\s]{2,40}?\b(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Way|Pl|Place|Pkwy|Parkway|Hwy|Highway|Turnpike|Tpke|Ct|Court)\.?)\s*,?\s*([A-Z][A-Za-z.' ]{1,30}),\s*${stateAlt}\s*(\d{5})?`));
  if (addr) {
    out.address = addr[1].trim();
    out.city = addr[2].trim();
    out.state = addr[3];
    out.zip = addr[4] ?? null;
  }

  // Labeled location: "Location: Hampden County, MA"
  const labeled = text.match(/(?:^|[\s|•·(])(?:location\s*[:\-–]|located in|based in|headquartered in|region\s*[:\-–]|area\s*:)\s*([^\n|•·]{3,60})/i);
  if (labeled) {
    out.locationText = labeled[1].replace(/\s+(listing id|industry|price|cash flow|revenue|asking|business for sale|state:|city:|serving|with|and).*$/i, "").trim().replace(/[.,;]+$/, "") || null;
  }

  // "City, ST 12345" / "City, ST"
  if (!out.state) {
    // Prefer "City, ST 12345" (most specific) over a bare "Region, ST" elsewhere in the text
    const cs =
      text.match(new RegExp(String.raw`\b([A-Z][a-zA-Z.']+(?:[ -][A-Z][a-zA-Z.']+){0,3}),\s*${stateAlt}\s+(\d{5})\b`)) ??
      text.match(new RegExp(String.raw`\b([A-Z][a-zA-Z.']+(?:[ -][A-Z][a-zA-Z.']+){0,3}),\s*${stateAlt}\b(?:\s+(\d{5}))?`));
    if (cs) {
      out.city = cs[1].replace(/^(in|of|near|serving)\s+/i, "").trim();
      out.state = cs[2];
      out.zip = cs[3] ?? null;
    }
  }
  // "City, New York"
  if (!out.state) {
    for (const name of STATE_NAME_LIST) {
      const rx = new RegExp(String.raw`\b([A-Z][a-zA-Z.']+(?: [A-Z][a-zA-Z.']+){0,3}),\s*${name}\b`);
      const mt = text.match(rx);
      if (mt) {
        const county = mt[1].match(/((?:(?:New|St\.?|Saint|Palm|Prince|Los|San|Santa|El|La) )?[A-Z][a-z]+ County)$/)?.[1];
        out.city = county ? null : mt[1];
        if (county) out.locationText = out.locationText ?? `${county}, ${name}`;
        out.state = stateFromName(name) ?? null;
        break;
      }
    }
  }
  if (!out.zip) {
    const z = text.match(new RegExp(String.raw`\b${stateAlt}\s+(\d{5})(?:-\d{4})?\b`));
    if (z) {
      out.zip = z[2];
      out.state = out.state ?? z[1];
    }
  }
  // Place hints (Long Island, Brooklyn…) or bare state names in the location text
  if (!out.state) {
    const hay = out.locationText ?? text;
    for (const [rx, st] of CORE_PLACE_HINTS) {
      if (rx.test(hay)) {
        out.state = st;
        out.locationText = out.locationText ?? hay.match(rx)![0];
        break;
      }
    }
  }
  if (!out.state && out.locationText) {
    for (const name of STATE_NAME_LIST) {
      if (new RegExp(`\\b${name}\\b`).test(out.locationText)) {
        out.state = stateFromName(name) ?? null;
        break;
      }
    }
    const code = out.locationText.match(new RegExp(`\\b${stateAlt}\\b`));
    if (!out.state && code) out.state = code[1];
  }
  // Last resort: a bare, capitalized state name anywhere ("Roofing Companies Tennessee")
  if (!out.state) {
    let best: { idx: number; st: string; name: string } | null = null;
    for (const name of STATE_NAME_LIST) {
      const mt = new RegExp(`\\b${name}\\b`).exec(text);
      if (mt && (!best || mt.index < best.idx) && !(name === "Virginia" && /West Virginia/.test(text.slice(mt.index - 5, mt.index + 8)))) {
        best = { idx: mt.index, st: stateFromName(name)!, name };
      }
    }
    if (best) {
      out.state = best.st;
      out.locationText = out.locationText ?? best.name;
    }
  }
  // Out-of-footprint region with no state ("Midwest", "Western U.S.", "Southeastern US")
  if (!out.state) {
    const region = text.match(NON_CORE_REGION);
    if (region) out.locationText = out.locationText && !NON_CORE_REGION.test(out.locationText) ? `${out.locationText} (${region[0]})` : region[0];
    else if (!out.locationText) out.locationText = text.match(/\b(northeast(ern)?( u\.?s\.?)?|tri-?state( area)?|mid-?atlantic|new england)\b/i)?.[0] ?? null;
  }
  out.state = normalizeState(out.state);
  if (out.city && /^(the|a|an|our|this|county|state)$/i.test(out.city)) out.city = null;
  return out;
}

const PHONE_RX = /(?:\+?1[\s.\-]?)?\(?\b(\d{3})\)?[\s.\-]?(\d{3})[\s.\-](\d{4})\b(?:\s*(?:x|ext\.?)\s*(\d{1,5}))?/g;

export function extractContacts(text: string, knownFirms: KnownFirm[] = []) {
  const emails = [...new Set(text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [])].filter((e) => !/\.(png|jpe?g|gif|svg|webp)$/i.test(e));
  const email = emails.find((e) => !/^(info|noreply|no-reply|support|admin|office|contact|hello|webmaster|privacy)@/i.test(e)) ?? emails[0] ?? null;

  let workPhone: string | null = null;
  let directPhone: string | null = null;
  const unlabeled: string[] = [];
  let mt: RegExpExecArray | null;
  PHONE_RX.lastIndex = 0;
  while ((mt = PHONE_RX.exec(text))) {
    if (/^(800|888|877|866|855|844|833)$/.test(mt[1]) && unlabeled.length + (workPhone ? 1 : 0) > 0) continue;
    const phone = `(${mt[1]}) ${mt[2]}-${mt[3]}${mt[4] ? ` x${mt[4]}` : ""}`;
    const pre = text.slice(Math.max(0, mt.index - 24), mt.index).toLowerCase();
    if (/(cell|mobile|direct|\bm\b|\bc\b|\bd\b)\s*[:.]?\s*$/.test(pre)) directPhone = directPhone ?? phone;
    else if (/(office|work|main|tel|phone|\bo\b|\bp\b|\bt\b|\bw\b)\s*[:.]?\s*$/.test(pre)) workPhone = workPhone ?? phone;
    else if (!unlabeled.includes(phone)) unlabeled.push(phone);
  }
  for (const p of unlabeled) {
    if (!workPhone) workPhone = p;
    else if (!directPhone && p !== workPhone) directPhone = p;
  }

  // Contact name
  let contactName: string | null = null;
  const NAME = String.raw`([A-Z][a-z]+(?:\s+[A-Z]\.)?\s+(?:[A-Z][a-z]*['\-]?)?[A-Z][a-zA-Z'\-]+)`;
  const labeled = text.match(new RegExp(String.raw`\b(?:contact(?: person)?|broker|advisor|listing agent|agent|presented by|represented by|intermediary|deal lead|managing director)\s*[:\-–]\s*${NAME}`, "i"));
  if (labeled) contactName = labeled[1];
  if (!contactName) {
    const lines = text.split(/\n/).map((l) => l.trim());
    const idx = lines.findIndex((l) => /^(best|regards|best regards|kind regards|thanks|thank you|sincerely|cheers|warm regards)[,!.]?$/i.test(l));
    if (idx >= 0) {
      const next = lines.slice(idx + 1).find((l) => l.length > 0);
      if (next && new RegExp(`^${NAME}(?:,.*)?$`).test(next)) contactName = next.split(",")[0].trim();
    }
  }
  if (!contactName && email) {
    // A capitalized 2–3 word line right above an email/phone line
    const lines = text.split(/\n/).map((l) => l.trim());
    const at = lines.findIndex((l) => l.includes(email));
    for (let i = at - 1; i >= Math.max(0, at - 4) && at > 0; i--) {
      if (new RegExp(`^${NAME}$`).test(lines[i])) {
        contactName = lines[i];
        break;
      }
    }
  }

  // Broker firm
  let brokerFirm: string | null = null;
  const firmLabel = text.match(/\b(?:firm|brokerage|broker firm|intermediary firm|investment bank|advisory firm)\s*[:\-–]\s*([^\n,|]{3,60})/i);
  if (firmLabel) brokerFirm = firmLabel[1].trim();
  if (!brokerFirm) {
    for (const line of text.split(/\n/)) {
      const sig = line.trim().match(/^(?:managing director|director|managing partner|partner|principal|president|senior advisor|advisor|business broker|broker|vice president|associate|ceo|founder)\s*[,|@–\-]\s*(.{3,60})$/i);
      if (sig && /^[A-Z]/.test(sig[1])) {
        brokerFirm = sig[1].trim();
        break;
      }
    }
  }
  if (!brokerFirm && email) {
    const dom = email.split("@")[1].toLowerCase();
    const hit = knownFirms.find((f) => f.domain && (dom === f.domain || dom.endsWith(`.${f.domain}`)));
    if (hit) brokerFirm = hit.name;
  }
  if (!brokerFirm) {
    const lower = text.toLowerCase();
    const hit = knownFirms
      .filter((f) => f.name.length > 4)
      .sort((a, b) => b.name.length - a.name.length)
      .find((f) => lower.includes(f.name.toLowerCase().replace(/\s*\(.*\)$/, "")));
    if (hit) brokerFirm = hit.name.replace(/\s*\(.*\)$/, "");
  }
  return { email, workPhone, directPhone, contactName, brokerFirm };
}

const BOILERPLATE = /(read more|»|\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d{1,2}, \d{4}|turn customer complaints|blog|newsletter|confidential|non-disclosure|\bnda\b|click here|unsubscribe|copyright|all rights reserved|privacy policy|view (one page|listing|details)|more info|learn more|request cim|sign up|register|cookie|@|\(\d{3}\))/i;

export function summarize(text: string, title?: string | null): string | null {
  // Drop email headers / greetings and everything after the sign-off
  const lines = text.split(/\n/);
  const signoff = lines.findIndex((l) => /^\s*(best|regards|best regards|kind regards|thanks|thank you|sincerely|cheers|warm regards)[,!.]?\s*$/i.test(l));
  const kept = (signoff >= 0 ? lines.slice(0, signoff) : lines).filter(
    (l) => !/^\s*(subject|from|to|cc|bcc|date|sent|re|fwd?)\s*:/i.test(l) && !/^\s*(hi|hello|dear|good (morning|afternoon))\b[^.]{0,40}[,!]?\s*$/i.test(l),
  );
  const body = deglue(kept.join("\n")).replace(/\s+/g, " ").trim();
  if (!body) return null;
  const sentences = body
    .split(/(?<=[.!?])\s+(?=[A-Z])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 50 && s.length <= 320 && !BOILERPLATE.test(s) && !/\b(revenue|sales|cash flow|price|ebitda|sde|profit|income)\*?\s*:?\s*\$/i.test(s) && !/^(sharing|please find|attached|see below)/i.test(s));
  const lead = sentences.filter((s) => !title || s.toLowerCase() !== title.toLowerCase()).slice(0, 2);

  const lower = body.toLowerCase();
  const angles: string[] = [];
  if (/recurring|contracted|contracts?\b|repeat (customers|clients)|subscription|maintenance agreements?|service agreements?|mltc|medicaid|medicare|managed care|route/.test(lower)) angles.push("recurring / contracted revenue base");
  const conc = lower.match(/(\d{2})%\s+of\s+(?:total\s+)?(?:revenue|sales)\s+(?:from|comes from|derived from)/);
  if (conc && parseInt(conc[1]) >= 20) angles.push(`customer concentration flag (${conc[1]}% from one source)`);
  else if (/no (single )?customer (accounts|represents)|diversified (customer|client)|low customer concentration/.test(lower)) angles.push("low customer concentration");
  if (/retir|succession|ready to (exit|step back)|transition|next chapter|exit plan/.test(lower)) angles.push("owner succession / retirement transition");
  if (/management team|general manager|gm in place|operations manager|key employees|semi-absentee|absentee|owner-independent|not dependent on the owner/.test(lower)) angles.push("management in place beyond owner");

  const parts = [...lead];
  if (angles.length) parts.push(`LCP angle: ${angles.join("; ")}.`);
  const out = parts.join(" ").trim();
  return out || null;
}

export function extractTitle(text: string): string | null {
  const subj = text.match(/^\s*(?:subject|re|fwd?|title|headline)\s*:\s*(.+)$/im);
  const raw = subj?.[1] ?? text.split(/\n/).map((l) => l.trim()).find((l) => l.length >= 6 && l.length <= 140 && !/^(from|to|cc|date|sent)\s*:/i.test(l));
  if (!raw) return null;
  return raw.replace(/^(?:(?:fw|fwd|re)\s*:\s*)+/i, "").replace(/^(new listing|new opportunity|teaser|deal alert)\s*[:\-–]\s*/i, "").trim().slice(0, 140) || null;
}

export function parseListingText(text: string, opts: { knownFirms?: KnownFirm[]; title?: string | null } = {}): ParsedListing {
  const clean = text.replace(/\r/g, "").replace(/\u00a0/g, " ");
  const fin = extractFinancials(clean);
  const loc = extractLocation(deglue(clean));
  const contacts = extractContacts(clean, opts.knownFirms);
  const title = opts.title ?? extractTitle(clean);
  const { sector, subVertical, weight: sectorWeight } = classifySector(clean, title);
  const url = clean.match(/https?:\/\/[^\s<>")\]]+/)?.[0]?.replace(/[.,;]+$/, "") ?? null;
  return {
    title,
    summary: summarize(clean, title),
    sector,
    subVertical,
    sectorWeight,
    ...fin,
    ...loc,
    ...contacts,
    listingUrl: url,
  };
}
