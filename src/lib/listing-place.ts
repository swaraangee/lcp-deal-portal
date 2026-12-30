/** Which location to trust when a listing's card, title and own page disagree. Pure. */
import { STATE_NAME_LIST, stateFromName } from "./criteria";

export interface Place {
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  locationText: string | null;
}

/** "Chiropractic Practice for Sale in Fairbanks, Alaska" → AK. Only where the title uses the state as a place, and names one. */
export function stateInTitle(title?: string | null): string | null {
  let rest = title ?? "";
  const hits = new Set<string>();
  for (const name of STATE_NAME_LIST) {
    const rx = new RegExp(`(?:,\\s*|\\b(?:[Ii]n|[Nn]ear)\\s+(?:[A-Z][\\w.']*,?\\s+){0,3}?|\\s[–—-]\\s+)${name}\\b(?![- ]style)`);
    if (!rx.test(rest)) continue;
    hits.add(stateFromName(name)!);
    rest = rest.replace(name, " "); // "West Virginia" must not count as "Virginia" too
  }
  return hits.size === 1 ? [...hits][0] : null;
}

/** "… for Sale in Fairbanks, Alaska" → Fairbanks. */
function cityInTitle(title: string, state: string): string | null {
  const m = title.match(/\b[Ii]n ([A-Z][\w.']*(?: [A-Z][\w.']*){0,2}), ([A-Z][A-Za-z ]+)/);
  return m && STATE_NAME_LIST.some((n) => m[2].startsWith(n) && stateFromName(n) === state) && !/County$/.test(m[1]) ? m[1] : null;
}

const only = (p: Place): Place => ({ address: p.address, city: p.city, state: p.state, zip: p.zip, locationText: p.locationText });

/**
 * The listing's page usually says more than its card, so it wins, unless its state contradicts the title or the
 * location printed on the card (it was read from a sidebar, another listing or the broker's own address).
 */
export function choosePlace(card: Place, page: Place, title: string): Place {
  const named = stateInTitle(title);
  const city = named ? cityInTitle(title, named) : null;
  // the title names the town: a page that gives another one is showing an advert or a different listing
  if (named && city && (page.state !== named || (page.city && page.city !== city))) {
    return card.state === named && card.city === city ? only(card) : { address: null, city, state: named, zip: null, locationText: `${city}, ${named}` };
  }
  if (!page.state) return card.state || !page.locationText ? only(card) : only(page);
  if (page.state === card.state) return only(page);
  if (named) {
    if (page.state === named) return only(page);
    if (card.state === named) return only(card);
    return { address: null, city: null, state: named, zip: null, locationText: `${named} (from the title)` };
  }
  // a state with no place beside it is only the source's default
  return card.state && (card.city || card.locationText) ? only(card) : only(page);
}
