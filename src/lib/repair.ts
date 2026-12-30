/**
 * Works out which saved Website Deals were misread by earlier scans, from the text saved with each deal. Pure: it only
 * proposes. A saved value is replaced or blanked only when something shows it is wrong; where the card and the listing's
 * page merely disagree, it goes to `check` for a person.
 */
import { choosePlace, stateInTitle } from "./listing-place";
import { parseListingText, type KnownFirm } from "./parse";
import { headlineFromCard, ownListingText, tidyTitle, titleProblem } from "./scrapers";

export interface SavedDeal {
  id: string;
  title: string;
  sourcePlatform: string | null;
  listingUrl: string | null;
  rawText: string | null;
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
}
export type RepairField = "title" | "location" | "broker" | FinField;
type FinField = "askingPrice" | "revenue" | "cashFlow" | "ebitda";
const FIN: FinField[] = ["askingPrice", "revenue", "cashFlow", "ebitda"];
export interface Change {
  field: RepairField;
  from: string | number | null;
  to: string | number | null;
  why: string;
}
export interface Repair<T extends SavedDeal = SavedDeal> {
  deal: T;
  changes: Change[];
  /** The card and the page disagree and nothing settles it */
  check: Change[];
  /** The deal as it would read afterwards, with other listings' text removed */
  next: T;
}

const SPLIT = "\n---\n";
/** A figure this many deals from one source share came from the site's own page furniture. */
const REPEATS = 5;
const near = (a: number, b: number, tol = 0.005) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * tol;

function amounts(text: string): number[] {
  return [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(mm|m|million|k)?\b/gi)].map((m) => Number(m[1].replace(/,/g, "")) * (/^k$/i.test(m[2] ?? "") ? 1e3 : m[2] ? 1e6 : 1));
}

/** Card, then the page up to the first sign of other listings. */
function split(raw: string): { card: string; own: string; foreign: string } {
  const [card, ...rest] = raw.split(SPLIT);
  const own = rest.map((p) => ownListingText(p));
  return { card, own: own.join(SPLIT), foreign: rest.map((p, i) => p.slice(own[i].length)).join("\n") };
}

export interface RepairContext {
  /** Same source + field + value → number of deals */
  figures: Map<string, number>;
  brokers: Map<string, number>;
  knownFirms: KnownFirm[];
}
const figureKey = (d: SavedDeal, f: FinField) => `${d.sourcePlatform}|${f}|${d[f]}`;
export function repairContext(deals: SavedDeal[], knownFirms: KnownFirm[]): RepairContext {
  const figures = new Map<string, number>();
  const brokers = new Map<string, number>();
  const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const d of deals) {
    for (const f of FIN) if (d[f] != null) add(figures, figureKey(d, f));
    if (d.brokerFirm) add(brokers, `${d.sourcePlatform}|${d.brokerFirm}`);
  }
  return { figures, brokers, knownFirms };
}

export function proposeRepair<T extends SavedDeal>(d: T, ctx: RepairContext): Repair<T> {
  const { card, own, foreign } = split(d.rawText ?? "");
  const changes: Change[] = [];
  const check: Change[] = [];
  const next: T = { ...d, rawText: foreign ? [card, own].filter(Boolean).join(SPLIT) : d.rawText };
  const url = d.listingUrl ?? "https://unknown.invalid/x";

  // Title
  const problem = titleProblem(d.title);
  const headline = headlineFromCard(card);
  const cutWord = /^[a-z]/.test(d.title) && card.toLowerCase().includes(`new${d.title.slice(0, 25).toLowerCase()}`); // "sletter for Online Creators"
  const lostNew = !/^new\b/i.test(d.title) && card.toLowerCase().includes(`new ${d.title.slice(0, 40).toLowerCase()}`) && /^(?:york|jersey|hampshire|england|mexico)\b/i.test(d.title);
  const title = problem && headline ? headline : tidyTitle(cutWord ? `New${d.title}` : lostNew ? `New ${d.title}` : d.title, url);
  if (title !== d.title) {
    changes.push({ field: "title", from: d.title, to: title, why: problem && headline ? problem : lostNew || cutWord ? "\"New\" was cut off the front" : "site name or code left in the title" });
    next.title = title;
  } else if (problem && !headline) check.push({ field: "title", from: d.title, to: null, why: `${problem}; the card has no headline either` });

  // Figures
  const c = parseListingText(card, { title });
  const ownAmounts = amounts(`${title}\n${card}\n${own}`);
  const foreignAmounts = amounts(foreign);
  for (const f of FIN) {
    const saved = d[f];
    if (saved == null) continue;
    const bare = f === "askingPrice" && c.priceUnlabeled ? c.askingPrice : null; // the card's price, without a label
    const onCard = f === "askingPrice" && c.priceUnlabeled ? null : c[f];
    if ([onCard, bare].some((x) => x != null && near(x, saved))) continue;
    const other = FIN.find((o) => o !== f && c[o] != null && near(c[o]!, saved, 0.0001));
    const inOwn = ownAmounts.some((x) => near(x, saved));
    const undisclosed = f === "askingPrice" && /asking price\s*:?\s*(?:not disclosed|undisclosed|on request|inquire)/i.test(card);
    const names: Record<FinField, string> = { askingPrice: "asking price", revenue: "revenue", cashFlow: "cash flow", ebitda: "EBITDA" };
    // the card's own number must not itself be another of its figures
    const usable = onCard != null && !FIN.some((o) => o !== f && c[o] === onCard) ? onCard : null;
    let wrong: string | null = null;
    if (other && (usable != null || undisclosed)) wrong = `this is the listing's ${names[other]}`;
    else if (undisclosed && f === "askingPrice" && d.revenue === saved) wrong = "the card says the price is not disclosed; this is the revenue";
    else if (f === "askingPrice" && usable != null && d.revenue === saved) wrong = "this is the listing's revenue";
    else if (!inOwn && foreignAmounts.some((x) => near(x, saved))) wrong = "read from another listing on the page";
    else if (!inOwn && (ctx.figures.get(figureKey(d, f)) ?? 0) >= REPEATS) wrong = "the same figure is on many deals from this source: read from another listing";
    else if (!inOwn && usable != null) wrong = "found nowhere in this listing's text";
    else if (usable != null && near(usable, saved, 0.1) && String(usable).replace(/0+$/, "").length > String(saved).replace(/0+$/, "").length) wrong = "rounded; the card has the exact figure";
    if (wrong) {
      changes.push({ field: f, from: saved, to: usable ?? bare, why: wrong });
      next[f] = (usable ?? bare) as T[FinField];
    } else if (usable != null && !near(usable, saved, 0.05)) check.push({ field: f, from: saved, to: usable, why: "the page and the card disagree" });
  }

  // Location
  const saved = { address: d.address, city: d.city, state: d.state, zip: d.zip, locationText: d.locationText };
  const cardPlace = { address: c.address, city: c.city, state: c.state, zip: c.zip, locationText: c.locationText };
  const premises = /^(?:leased|owned|rented|business can be moved|can be moved|relocatable|not disclosed|undisclosed)$/i;
  const placeText = (p: typeof saved) => [p.city, p.state].filter(Boolean).join(", ") || p.locationText;
  let place = saved;
  let why = "";
  const named = stateInTitle(title);
  if (d.state && ((cardPlace.state && cardPlace.state !== d.state) || (named && named !== d.state))) {
    place = choosePlace(cardPlace, saved, title);
    why = named && named !== d.state ? "contradicts the title" : "contradicts the card";
  } else if (d.state && !cardPlace.state && !named && foreign && new RegExp(`\\b${d.state}\\b`).test(foreign) && !(d.city && `${card}\n${own}`.includes(d.city))) {
    place = { address: null, city: null, state: null, zip: null, locationText: c.locationText };
    why = "read from another listing on the page";
  }
  if (place === saved && premises.test(d.locationText ?? "")) [place, why] = [{ ...saved, locationText: placeText({ ...cardPlace }) }, "describes the premises, not a place"];
  if (place.state === saved.state && premises.test(place.city ?? "")) [place, why] = [{ ...place, city: cardPlace.city, locationText: place.locationText ?? cardPlace.locationText }, why || "\"Not Disclosed\" saved as a city"];
  if (JSON.stringify(place) !== JSON.stringify(saved)) {
    const text = (p: typeof saved) => [[p.city, p.state].filter(Boolean).join(", "), p.locationText].filter(Boolean).join(" · ") || null;
    changes.push({ field: "location", from: text(saved), to: text(place), why });
    Object.assign(next, place);
  }

  // Broker
  const host = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  const quiet = /(^|\.)quietlight\.com$/i.test(host);
  if (quiet && d.brokerFirm !== "Quiet Light Brokerage") {
    changes.push({ field: "broker", from: d.brokerFirm, to: "Quiet Light Brokerage", why: "Quiet Light is the broker on its own listings" });
    next.brokerFirm = "Quiet Light Brokerage";
  } else if (d.brokerFirm && (ctx.brokers.get(`${d.sourcePlatform}|${d.brokerFirm}`) ?? 0) >= 2) {
    const reread = parseListingText(`${card}\n${own}`, { knownFirms: ctx.knownFirms.filter((f) => f.name !== d.sourcePlatform) }).brokerFirm;
    const generic = /^business(?:es)? for sale$/i.test(d.brokerFirm);
    const headlinePart = new RegExp(`\\bFirm\\s*:\\s*${d.brokerFirm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(`${card}\n${d.rawText}`);
    const footer = (d.rawText ?? "").includes(`${d.brokerFirm} Alternative`) && reread !== d.brokerFirm;
    if (generic || headlinePart || footer) {
      changes.push({ field: "broker", from: d.brokerFirm, to: reread !== d.brokerFirm ? reread : null, why: generic ? "a phrase from the page, not a firm" : headlinePart ? "part of another listing's headline" : "a footer link, not the broker" });
      next.brokerFirm = reread !== d.brokerFirm ? reread : null;
    }
  }
  return { deal: d, changes, check, next };
}
