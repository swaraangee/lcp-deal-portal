/**
 * Cleans an email before anything is extracted from it: quoted threads, signatures, mobile footers, legal notices and
 * unsubscribe blocks are taken out, then office addresses that keep turning up in one sender's footers. Used by both
 * the LCP and VP scanners, each with its own address history. Pure: the stored body is never changed.
 */

// ── HTML → text ──────────────────────────────────────────────────────────────
/** Plain text from HTML. Line breaks in the HTML source are only spaces (except in <pre>); tags decide the lines. */
export function htmlToText(html: string): string {
  return html
    .replace(/\r\n?/g, "\n")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, t: string) => `<p>${t.replace(/\n/g, "<br>")}</p>`)
    .replace(/\n/g, " ")
    .replace(/<(?:br|hr)\b[^>]*>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section|blockquote)>/gi, "\n")
    .replace(/<(?:p|div|table|blockquote)\b[^>]*>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&amp;/gi, "&");
}
const LOOKS_HTML = /<(?:html|body|div|p|br|table|td|span)\b[^>]*>/i;

// ── Addresses ────────────────────────────────────────────────────────────────
const SUFFIX = "(?:St|Street|Ave|Avenue|Blvd|Boulevard|Rd|Road|Pl|Place|Pkwy|Parkway|Dr|Drive|Ln|Lane|Ct|Court|Ter|Terrace|Way|Hwy|Highway|Tpke|Turnpike|Sq|Square|Concourse|Plaza|Broadway)";
const STREET = `(?:\\d{1,6}(?:[-–]\\d{1,6})?[A-Za-z]?|One|Two|Three|Four|Five|Six|Seven|Eight|Nine|Ten)[ \\t]+(?:(?:[NSEW]\\.?|North|South|East|West)[ \\t]+)?(?:Avenue of the Americas|(?:(?:\\d{1,3}(?:st|nd|rd|th)|[A-Z][A-Za-z.'-]*)[ \\t]+){0,3}?${SUFFIX}\\b\\.?)`;
const UNIT = "(?:[ \\t]*[,|•·\\n]?[ \\t]*(?:\\d{1,3}(?:st|nd|rd|th)[ \\t]+(?:Floor|Fl)\\b\\.?|(?:Suite|Ste\\.?|Floor|Fl\\.?|Unit|#)[ \\t]*[\\w-]+))?";
const CITY = "(?:[ \\t]*[,|•·\\n]?[ \\t]*[A-Z][A-Za-z.'-]+(?:[ \\t][A-Z][A-Za-z.'-]+){0,3},?[ \\t]+(?:[A-Z]{2}|New York|New Jersey|Connecticut)\\b(?:[ \\t]+\\d{5}(?:-\\d{4})?)?)?";
const addressRx = () => new RegExp(`\\b(${STREET})${UNIT}${CITY}`, "g");

const ABBR: [RegExp, string][] = [[/\bstreet\b/g, "st"], [/\bavenue\b/g, "ave"], [/\broad\b/g, "rd"], [/\bplace\b/g, "pl"], [/\bboulevard\b/g, "blvd"], [/\bdrive\b/g, "dr"], [/\bwest\b/g, "w"], [/\beast\b/g, "e"], [/\bnorth\b/g, "n"], [/\bsouth\b/g, "s"]];
const keyOf = (street: string) => ABBR.reduce((k, [rx, to]) => k.replace(rx, to), street.toLowerCase().replace(/[–—]/g, "-").replace(/[^a-z0-9-]+/g, " ").trim());

export interface FoundAddress {
  /** Street only, normalized: "1290 Avenue of the Americas, New York" and "1290 ave of the americas" are one address */
  key: string;
  address: string;
  at: number;
}
export function findAddresses(text: string): FoundAddress[] {
  return [...text.matchAll(addressRx())].map((m) => ({ key: keyOf(m[1]), address: m[0].replace(/\s+/g, " ").trim(), at: m.index }));
}

// ── Line tests ───────────────────────────────────────────────────────────────
/** A line about the deal itself: never removed as part of a footer. */
const DEALISH = /\$\s?\d|\b\d+\s+(?:residential |apartment )?(?:units?|apartments|families)\b|\bcap rate\b|\basking\b|\bnoi\b|\bebitda\b|\bcash flow\b|\b(?:gross|annual) (?:revenue|sales)\b|\b[\d,]{3,}\s*(?:sf|sq\.? ?ft|square feet)\b/i;
/** "Cushman & Wakefield is pleased to present": a pitch, not the start of a signature. */
const PITCH = /\b(?:pleased|proud|excited) to\b|\bpresents?\b|\bfor (?:sale|lease)\b|\boffering\b|\bjust listed\b|\bnew listing\b/i;
const PHONE = /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.\-/]{0,2}\d{3}[\s.-]\d{4}\b/;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;
const URL = /\b(?:https?:\/\/|www\.)\S+|^\s*[\w-]+\.(?:com|net|org|nyc)\s*$/i;
const ROLE = /\b(?:managing director|executive director|director|vice president|president|associate|broker|principal|partner|advisor|agent|salesperson|realtor|ceo|chairman|founder|analyst|manager|licensed)\b/i;
const FIRM = /\b(?:llc|llp|inc|corp|ltd|realty|real estate|properties|group|partners|advisors|capital|associates|brokerage|brokers|wakefield|jll|cbre|colliers|newmark|millichap|avison young)\b/i;
const NAME = /^[A-Z][a-z]+(?:\s+[A-Z]\.)?(?:\s+[A-Z][A-Za-z'’-]+){1,2}(?:,\s*[A-Z][A-Za-z., ]{1,20})?$/;

const letters = (ls: string[]) => ls.join(" ").replace(/[^a-z]/gi, "").length;
const isProse = (l: string) => l.length > 110 || (l.split(/\s+/).length >= 11 && /[.!?]$/.test(l));
/** What on this line suggests a signature. Empty = nothing. */
function indicators(l: string): string[] {
  if (l.length > 160 || isProse(l)) return [];
  return [PHONE.test(l) && "phone", EMAIL.test(l) && "email", URL.test(l) && "url", l.length < 90 && ROLE.test(l) && "role", l.length < 90 && FIRM.test(l) && "firm", findAddresses(l).length > 0 && "address"].filter((x): x is string => Boolean(x));
}

const MOBILE = /^(?:sent (?:from|via|using) (?:my |an? )?[\w .'-]{2,40}|get outlook for (?:ios|android).*|(?:please )?excuse (?:any |the |my )?(?:typos|brevity).*)$/i;
const SIGN_OFF = /^(?:(?:warm|kind|best|many)?\s*(?:regards|wishes|thanks)|best|thanks|thank you|thanks (?:again|so much)|sincerely|cheers|respectfully|yours truly|all the best)\s*[,.!–-]*(?:\s+[A-Z][a-z]+(?:\s[A-Z][a-z'-]+)?)?$/i;
const LEGAL =
  /\bconfidentiality (?:notice|note|disclaimer|statement)\b|\b(?:legal )?disclaimer\s*:|\bimportant notice\s*:|\bthis (?:e-?mail|message|communication|transmission)(?: message)?(?:,? (?:and|including) any (?:attachments?|files?)[^.]{0,40})?[^.]{0,60}\b(?:confidential|privileged|intended (?:solely|only)|proprietary)\b|\bif you are not the intended recipient\b|\bif you (?:have )?received this (?:e-?mail|message|communication|transmission) in error\b|\b(?:information|material)s? (?:contained|set forth|provided)?\s*(?:herein|above|in this (?:e-?mail|message))[^.]{0,80}\b(?:obtained from sources|deemed reliable|believed (?:to be )?reliable|not (?:been )?(?:verified|guaranteed))|\bwe have not verified it\b|\bno warranty or representation\b|\bwire fraud\b|\bcircular 230\b/i;
const UNSUB =
  /\bunsubscribe\b|\bopt[- ]out\b|\b(?:manage|update|change) (?:your )?(?:e-?mail |subscription |communication )?preferences\b|\byou(?:'re| are| have)?(?: been)? (?:receiving|received|added to|subscribed)[^.]{0,60}\b(?:e-?mail|message|list|because|updates)\b|\bdistribution list\b|\bmailing list\b|\b(?:our )?mailing address(?: is)?\b|\bthis (?:e-?mail|message) was sent (?:to|by)\b|\bto be removed\b|\bview (?:this (?:e-?mail )?)?(?:in|on) (?:your |a )?(?:web )?browser\b|\bprivacy policy\b/i;
const COPYRIGHT = /©|\(c\) ?(?:19|20)\d\d|\bcopyright\b|\ball rights reserved\b/i;

// ── Threads ──────────────────────────────────────────────────────────────────
const unquote = (l: string) => l.replace(/^(?:\s*>)+ ?/, "");
const FORWARDED = /^\W*(?:-+\s*forwarded (?:message|by)\b.*|begin forwarded message:?)\W*$/i;
const ORIGINAL = /^[-_\s]*original (?:message|e-?mail)[-_\s]*$/i;
const HEADER_KEY = /^\*?(from|sent|date|to|cc|bcc|subject|reply-to|importance|attachments)\s*:\*?/i;
/** From: with at least two of Sent / Date / To / Subject under it (Outlook, Gmail and Apple Mail headers). */
const isHeaderBlock = (ls: string[], i: number) =>
  /^\*?from\s*:/i.test(ls[i]) && new Set(ls.slice(i + 1, i + 9).map((l) => l.match(HEADER_KEY)?.[1].toLowerCase()).filter((k) => k && /^(sent|date|to|subject)$/.test(k))).size >= 2;
/** "On Mon, Jan 5, 2026 at 9:12 AM Jane Doe <jane@x.com> wrote:", also when wrapped over up to three lines. */
function wroteLines(ls: string[], i: number): number {
  if (!/^on\b/i.test(ls[i])) return 0;
  for (let n = 1; n <= 3; n++) {
    const s = ls.slice(i, i + n).join(" ").trim();
    if (/\bwrote:$/i.test(s)) return s.length < 260 && /\d/.test(s) ? n : 0;
  }
  return 0;
}

export type Layer = "signature" | "quoted" | "mobile" | "legal" | "unsubscribe";
export interface Removed {
  layer: Layer;
  text: string;
  /** Who wrote it: the original sender inside a forwarded message */
  sender: string | null;
}
export interface Stripped {
  text: string;
  removed: Removed[];
  /** The message was a forward and what is left is mostly the original sender's */
  originalSender: string | null;
}

/** Runs every layer in order. Signatures are only cut when several lines look like one: a one-line reply or a bare name stays. */
export function stripEmail(raw: string, ctx: { subject?: string | null; senderName?: string | null; senderEmail?: string | null } = {}, depth = 0): Stripped {
  const text = (LOOKS_HTML.test(raw) ? htmlToText(raw) : raw).replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  const lines = text.split("\n").map((l) => l.replace(/[ \t]{2,}/g, " ").trim());
  const removed: Removed[] = [];
  const sender = ctx.senderEmail ?? null;

  const bare = lines.map((l) => unquote(l));
  const at = bare.findIndex((l, i) => FORWARDED.test(l) || ORIGINAL.test(l) || isHeaderBlock(bare, i) || wroteLines(bare, i) > 0);
  if (at < 0) {
    const kept = lines.filter((l) => !/^>/.test(l));
    if (kept.length < lines.length && letters(kept) > 0) {
      removed.push({ layer: "quoted", text: lines.filter((l) => /^>/.test(l)).join("\n"), sender });
      return { text: footers(kept, ctx.senderName, sender, removed), removed, originalSender: null };
    }
    return { text: footers(bare, ctx.senderName, sender, removed), removed, originalSender: null };
  }

  const note = footers(lines.slice(0, at), ctx.senderName, sender, removed);
  const rest = bare.slice(at);
  const subject = ctx.subject ?? "";
  const isReply = /^\s*re\s*:/i.test(subject);
  const forwarded = depth < 5 && (FORWARDED.test(rest[0]) || /^\s*(?:fw|fwd)\s*:/i.test(subject) || letters([note]) === 0 || (!isReply && letters([note]) < 200 && !DEALISH.test(note) && !wroteLines(rest, 0)));
  if (!forwarded) {
    removed.push({ layer: "quoted", text: rest.join("\n"), sender });
    return { text: note, removed, originalSender: null };
  }

  // a forward: the deal is in the original message, so drop its headers and clean that message by itself
  let i = FORWARDED.test(rest[0]) || ORIGINAL.test(rest[0]) ? 1 : 0;
  while (i < rest.length && !rest[i]) i++;
  const from = i;
  i += wroteLines(rest, i);
  for (let blank = 0; i < rest.length; i++) {
    if (HEADER_KEY.test(rest[i])) blank = 0;
    else if (!rest[i] && ++blank === 1 && HEADER_KEY.test(rest.slice(i + 1).find(Boolean) ?? "")) continue;
    // a long To: / Cc: list wraps onto the next lines
    else if (!(rest[i] && EMAIL.test(rest[i]) && /[;,>]$/.test(rest[i - 1] ?? "") && i > from)) break;
  }
  const head = rest.slice(from, i);
  const field = (k: string) => head.find((l) => new RegExp(`^\\*?${k}\\s*:`, "i").test(l))?.replace(/^[^:]*:\*?\s*/, "") ?? null;
  const fromLine = field("from") ?? head.join(" ");
  const originalSender = fromLine.match(EMAIL)?.[0].toLowerCase() ?? null;
  const inner = stripEmail(rest.slice(i).join("\n"), { subject: field("subject"), senderName: fromLine.replace(/[<[(].*$/, "").replace(/["*]/g, "").trim() || null, senderEmail: originalSender }, depth + 1);
  if (head.length) removed.push({ layer: "quoted", text: head.join("\n"), sender });
  return { text: [note, inner.text].filter(Boolean).join("\n\n"), removed: [...removed, ...inner.removed], originalSender: inner.originalSender ?? originalSender };
}

/** Signature, mobile, legal and unsubscribe layers of one message. */
function footers(input: string[], senderName: string | null | undefined, sender: string | null, removed: Removed[]): string {
  let ls = [...input];
  const take = (layer: Layer, start: number, end: number) => {
    const text = ls.slice(start, end).filter(Boolean).join("\n");
    if (text) removed.push({ layer, text, sender });
    ls.splice(start, end - start);
  };
  const hasDeal = (a: number, b = ls.length) => ls.slice(a, b).some((l) => DEALISH.test(l));

  // RFC 3676 "-- ". Some blasts use "--" as a divider, so what follows must not be about the deal.
  const mark = ls.findIndex((l) => l === "--");
  if (mark >= 0 && !hasDeal(mark + 1)) take("signature", mark, ls.length);

  for (let i = ls.length - 1; i >= 0; i--) if (MOBILE.test(ls[i])) take("mobile", i, i + 1);

  // legal and unsubscribe text, which can sit inside a paragraph: cut from its sentence up to the next deal sentence
  const cutInline = (i: number, rx: RegExp, layer: Layer): boolean => {
    const m = rx.exec(ls[i])!;
    const start = Math.max(0, ...[...ls[i].slice(0, m.index).matchAll(/[.!?|]\s+/g)].map((x) => x.index + x[0].length));
    const tail = ls[i].slice(start).split(/(?<=[.!?])\s+(?=[A-Z$])/);
    const resume = tail.findIndex((s, k) => k > 0 && DEALISH.test(s) && !rx.test(s));
    const cut = resume < 0 ? tail : tail.slice(0, resume);
    removed.push({ layer, text: cut.join(" "), sender });
    ls[i] = [ls[i].slice(0, start).replace(/[|\s]+$/, ""), ...(resume < 0 ? [] : tail.slice(resume))].filter(Boolean).join(" ");
    return resume < 0;
  };
  for (let i = 0; i < ls.length; i++) {
    if (!LEGAL.test(ls[i]) || !cutInline(i, LEGAL, "legal")) continue;
    let end = i + 1;
    while (end < ls.length && ls[end] && !DEALISH.test(ls[end]) && !SIGN_OFF.test(ls[end]) && (isProse(ls[end]) || ls[end].length > 45 || /[.;,]$/.test(ls[end]))) end++;
    take("legal", i + 1, end);
  }
  const footerish = (l: string) => !l || (!DEALISH.test(l) && !isProse(l) && (UNSUB.test(l) || COPYRIGHT.test(l) || indicators(l).length > 0 || /^[A-Z][A-Za-z. ]+,\s*[A-Z]{2}\s+\d{5}/.test(l)));
  for (let i = 0; i < ls.length; i++) {
    if (!UNSUB.test(ls[i]) || (DEALISH.test(ls[i]) && ls[i].length < 80 && !/unsubscribe/i.test(ls[i]))) continue;
    const footer = letters(ls.slice(0, i)) > 80 && !hasDeal(i + 1); // not the "view in browser" line above a blast
    if (!cutInline(i, UNSUB, "unsubscribe") || !footer) continue;
    let end = i + 1;
    while (end < ls.length && footerish(ls[end])) end++;
    take("unsubscribe", i + 1, end);
    // "Cushman & Wakefield · 1290 Avenue of the Americas" just above the link
    let up = i;
    while (up > 0 && i - up < 4 && ls[up - 1] && !DEALISH.test(ls[up - 1]) && (COPYRIGHT.test(ls[up - 1]) || URL.test(ls[up - 1]) || (ls[up - 1].length < 140 && FIRM.test(ls[up - 1]) && !isProse(ls[up - 1])) || (findAddresses(ls[up - 1]).length > 0 && (FIRM.test(ls[up - 2] ?? "") || COPYRIGHT.test(ls[up - 2] ?? ""))))) up--;
    take("unsubscribe", up, i);
    i = up;
  }

  // sign-off with a signature under it
  for (let i = 0; i < ls.length; i++) {
    if (!SIGN_OFF.test(ls[i])) continue;
    let end = i + 1;
    let count = 0;
    while (end < ls.length && count < 18 && !DEALISH.test(ls[end]) && !PITCH.test(ls[end]) && !isProse(ls[end])) if (ls[end++]) count++;
    // stopped at a deal line: the paragraph it belongs to ("77 Water Street" above "Asking $8M") is the deal's too
    if (end < ls.length && ls[end]) while (end > i + 1 && ls[end - 1]) end--;
    if (ls.slice(i + 1, end).filter((l) => indicators(l).length).length >= 2) take("signature", i, end);
  }

  // signature with no sign-off: the last lines, starting at a name, title or firm
  let top = ls.length;
  for (let n = 0; top > 0 && n < 24 && !DEALISH.test(ls[top - 1]) && !PITCH.test(ls[top - 1]) && !isProse(ls[top - 1]) && !/^[•*]/.test(ls[top - 1]); top--) if (ls[top - 1]) n++;
  const who = senderName?.trim().toLowerCase();
  const isWho = (l: string) => Boolean(who && who.length > 4 && l.toLowerCase().startsWith(who));
  for (let i = top; i < ls.length; i++) {
    const l = ls[i];
    const own = indicators(l);
    const starts = isWho(l) || (NAME.test(l) && !own.includes("address") && ls.slice(i + 1, i + 4).some((x) => indicators(x).some((k) => k !== "address" && k !== "url"))) || ((own.includes("firm") || own.includes("role")) && !own.includes("address"));
    if (!starts) continue;
    const tail = ls.slice(i);
    const kinds = new Set(tail.flatMap(indicators));
    if (tail.filter((x) => indicators(x).length).length >= 3 && (kinds.has("phone") || kinds.has("email")) && (kinds.has("role") || kinds.has("firm") || isWho(l)) && letters(ls.slice(0, i)) >= 20) take("signature", i, ls.length);
    break;
  }
  return ls.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ── Repeated office addresses ────────────────────────────────────────────────
interface Seen {
  a: string;
  /** Different emails (by headline) that had it in a footer or beside the sender's name / elsewhere in the body */
  f: string[];
  b: string[];
  /** Was in a subject line: a property, whatever else happens */
  p?: 1;
  t: number;
}
/** Sender domain → address → sightings. Kept in AppMeta (LCP) and VpMeta (VP), never shared. */
export type AddressHistory = Record<string, Record<string, Seen>>;
export const ADDRESS_HISTORY_KEY = "email.signatureAddresses";
const REPEATS = 2;
const FREE_MAIL = /^(?:gmail|googlemail|yahoo|hotmail|outlook|live|msn|aol|icloud|me|comcast|verizon|optonline)\.(?:com|net)$/;
/** cbre.com for jane@mail.cbre.com; the full address on free mail, where senders share nothing. */
export const senderKey = (email: string | null | undefined): string | null => {
  const dom = email?.toLowerCase().split("@")[1];
  if (!dom) return null;
  return FREE_MAIL.test(dom) ? email!.toLowerCase() : dom.split(".").slice(-2).join(".");
};
const headline = (s: string) => s.toLowerCase().replace(/^(?:\s*(?:re|fwd?|reminder|updated?)\s*:)+/, "").replace(/[^a-z0-9]+/g, " ").trim().slice(0, 40);
const note = (list: string[], h: string) => (list.includes(h) || list.length >= 5 ? list : [...list, h]);

export interface IgnoredAddress {
  address: string;
  sender: string;
  subject: string;
  /** signature: was inside a removed footer. repeated: was in the body, but is this sender's office address. */
  why: "signature" | "repeated";
}
export interface CleanEmail {
  /** What to extract from */
  text: string;
  /** Removed signature lines: only for the broker's own name, firm and phone */
  signature: string;
  ignored: IgnoredAddress[];
}

/** Strips an email and drops this sender's known office addresses. `history` is updated in place. */
export function cleanEmail(e: { subject: string; senderName: string | null; senderEmail: string | null; text: string }, history: AddressHistory = {}): CleanEmail {
  const s = stripEmail(e.text, e);
  const own = senderKey(s.originalSender ?? e.senderEmail);
  const now = Date.now();
  const h = headline(e.subject);
  const inSubject = new Set(findAddresses(e.subject).map((a) => a.key));
  const body = findAddresses(s.text);
  const bodyKeys = new Set(body.map((a) => a.key));
  const see = (dom: string | null, a: FoundAddress, where: "f" | "b") => {
    if (!dom) return;
    const rec = ((history[dom] ??= {})[a.key] ??= { a: a.address.slice(0, 120), f: [], b: [], t: now });
    rec[where] = note(rec[where], h);
    rec.t = now;
    if (inSubject.has(a.key)) rec.p = 1;
  };

  const ignored: IgnoredAddress[] = [];
  const add = (a: FoundAddress, sender: string | null, why: IgnoredAddress["why"]) => {
    if (!ignored.some((x) => keyOf(x.address) === a.key || x.address === a.address)) ignored.push({ address: a.address.slice(0, 120), sender: sender ?? "unknown sender", subject: e.subject.slice(0, 120), why });
  };
  for (const r of s.removed) {
    if (r.layer === "quoted") continue;
    const dom = senderKey(r.sender);
    for (const a of findAddresses(r.text)) {
      see(dom, a, "f");
      if (!bodyKeys.has(a.key) && !inSubject.has(a.key)) add(a, dom, "signature");
    }
  }
  const who = e.senderName?.trim().toLowerCase();
  const names = who && who.length > 4 ? [...s.text.toLowerCase().matchAll(new RegExp(who.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g"))].map((m) => m.index) : [];
  for (const a of body) {
    // beside the sender's name only counts when the email also has another address that can be the property
    const beside = (bodyKeys.size > 1 || inSubject.size > 0) && names.some((n) => a.at > n && a.at - n < 250);
    see(own, a, beside ? "f" : "b");
  }

  const known = own ? history[own] ?? {} : {};
  const office = (key: string) => {
    const r = known[key];
    return Boolean(r && !r.p && !inSubject.has(key) && r.f.length >= REPEATS && r.f.length > r.b.filter((x) => !r.f.includes(x)).length);
  };
  const text = s.text.replace(addressRx(), (all, street: string) => {
    if (!office(keyOf(street))) return all;
    add({ key: keyOf(street), address: all.replace(/\s+/g, " ").trim(), at: 0 }, own, "repeated");
    return " ";
  });
  return { text, signature: s.removed.filter((r) => r.layer === "signature").map((r) => r.text).join("\n"), ignored };
}

/** Keeps the history small: the most recently seen 400 senders, 25 addresses each. */
export function trimHistory(h: AddressHistory): AddressHistory {
  const latest = (r: Record<string, Seen>) => Math.max(0, ...Object.values(r).map((x) => x.t));
  return Object.fromEntries(
    Object.entries(h).sort((a, b) => latest(b[1]) - latest(a[1])).slice(0, 400)
      .map(([d, r]) => [d, Object.fromEntries(Object.entries(r).sort((a, b) => b[1].f.length - a[1].f.length || b[1].t - a[1].t).slice(0, 25))]),
  );
}

/** One line for the scan log: " · 3 signature addresses ignored: 1290 Avenue of the Americas (cushwake.com); …" */
export function ignoredNote(list: IgnoredAddress[]): string {
  if (!list.length) return "";
  const unique = [...new Set(list.map((x) => `${x.address} (${x.sender}${x.why === "repeated" ? ", repeated" : ""})`))];
  return ` · ${list.length} signature address${list.length === 1 ? "" : "es"} ignored: ${unique.slice(0, 12).join("; ")}${unique.length > 12 ? `; +${unique.length - 12} more` : ""}`;
}
