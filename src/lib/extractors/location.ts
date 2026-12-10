/**
 * Shared location layers (pure — client and server safe), applied after the explicit "City, ST" extraction in
 * parse.ts → extractLocation():
 *   1. ZIP prefix → state (explicit "City, ST" / state names are handled by parse.ts)
 *   2. Regional / metro broker phrasing → normalized label + state
 *   3. Non-broker business phone area code → state, marked inferred
 * Anything found past layer 1 carries a `locationNote` ("inferred" | "from doc") shown as a subtle hint in the UI.
 */
export type LocationNote = "inferred" | "from doc";
export interface LocationFill {
  state: string;
  label: string | null;
  note: LocationNote | null;
}

/** 3-digit ZIP prefix → state, for the footprint states. */
export function stateFromZip(zip: string): string | null {
  const n = Number(zip.slice(0, 3));
  if (n >= 6 && n <= 9) return "PR";
  if (n >= 10 && n <= 27) return "MA";
  if (n >= 28 && n <= 29) return "RI";
  if (n >= 60 && n <= 69) return "CT";
  if (n >= 70 && n <= 89) return "NJ";
  if (n >= 100 && n <= 149) return "NY";
  if (n >= 150 && n <= 196) return "PA";
  return null;
}

/** Broker phrasing → [pattern, label, anchor state]. Multi-state regions anchor to their core state. */
const REGIONS: [RegExp, string, string][] = [
  [/\btri-?\s?state( area| region)?\b/i, "Tri-State", "NY"],
  [/\b(nyc|new york city|greater new york)[ -]metro( area)?\b|\bmetro\s*(ny|nyc|new york)\b|\bnew york metro\b/i, "NYC Metro", "NY"],
  [/\blong island\b/i, "Long Island", "NY"],
  [/\bwestchester( county)?\b/i, "Westchester", "NY"],
  [/\bhudson valley\b/i, "Hudson Valley", "NY"],
  [/\b(northern|north) (nj|new jersey|jersey)\b/i, "Northern NJ", "NJ"],
  [/\bcentral (nj|new jersey|jersey)\b/i, "Central NJ", "NJ"],
  [/\b(south(ern)?|south) (nj|new jersey|jersey)\b/i, "South Jersey", "NJ"],
  [/\bfairfield county\b/i, "Fairfield County", "CT"],
  [/\bgreater boston\b|\bboston metro\b/i, "Greater Boston", "MA"],
  [/\bnew england\b/i, "New England", "MA"],
  [/\b(eastern|east) (pa|pennsylvania)\b/i, "Eastern PA", "PA"],
  [/\blehigh valley\b/i, "Lehigh Valley", "PA"],
  [/\bmid-?\s?atlantic\b/i, "Mid-Atlantic", "PA"],
];

const AREA_CODES: Record<string, string[]> = {
  NJ: ["201", "551", "732", "848", "862", "908", "973"],
  NY: ["212", "315", "347", "516", "518", "585", "607", "631", "646", "716", "718", "845", "914", "917", "929"],
  CT: ["203", "475", "860", "959"],
  MA: ["339", "351", "413", "508", "617", "774", "781", "857", "978"],
  RI: ["401"],
  PA: ["215", "267", "412", "484", "570", "610", "717", "724", "814", "878"],
};
const AREA_STATE = new Map(Object.entries(AREA_CODES).flatMap(([st, codes]) => codes.map((c) => [c, st] as const)));
const PHONE = /(?:\+?1[\s.\-]?)?\(?\b([2-9]\d{2})\)?[\s.\-]?\d{3}[\s.\-]\d{4}\b/g;
/** A phone introduced as the broker's / a person's line is not the business's. */
const PERSONAL_PHONE = /(broker|agent|contact|direct|cell|mobile|call|email|e-mail|advisor|intermediary|fax)\W{0,3}(?:(?:at|on|is|number|line|#)\W{0,6})?$/i;

export function regionFill(text: string): LocationFill | null {
  for (const [rx, label, st] of REGIONS) if (rx.test(text)) return { state: st, label, note: "inferred" };
  return null;
}

export function areaCodeFill(text: string): LocationFill | null {
  PHONE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = PHONE.exec(text))) {
    if (PERSONAL_PHONE.test(text.slice(Math.max(0, m.index - 30), m.index))) continue;
    const st = AREA_STATE.get(m[1]);
    if (st) return { state: st, label: null, note: "inferred" };
  }
  return null;
}

/** Layers 1b–3 for text where the explicit extractor found no state. */
export function fillLocation(text: string, zip?: string | null): LocationFill | null {
  const z = zip ?? text.match(/[A-Za-z],\s*(\d{5})\b(?!,\d)|\bzip(?: code)?\s*[:#]?\s*(\d{5})\b/i)?.slice(1).find(Boolean) ?? null;
  const zs = z ? stateFromZip(z) : null;
  if (zs) return { state: zs, label: null, note: null };
  return regionFill(text) ?? areaCodeFill(text);
}

export const LOCATION_TAG = /\s*\((inferred|from doc)[^)]*\)\s*$/i;
export const tagLocation = (s: string, note: LocationNote | null | undefined) => (note && !LOCATION_TAG.test(s) ? `${s} (${note})` : s);
