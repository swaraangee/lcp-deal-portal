/**
 * Acquisitions-inbox scanner (Intermedia Exchange / Outlook / any IMAP server). Server-only.
 *
 * Reads IMAP_HOST / IMAP_PORT (993) / IMAP_USER / IMAP_PASS (+ optional IMAP_MAILBOX, IMAP_SECURE).
 *
 * The whole mailbox is scanned, tracked by IMAP UID (stable within a mailbox's UIDVALIDITY):
 *   • a UID cursor `[low, high]` in AppMeta marks the contiguous range already processed;
 *   • every run first takes NEW mail (UID > high, oldest first), then works the historical BACKLOG
 *     (UID < low, newest first) until the per-request time budget (35 s) runs out;
 *   • the cursor moves after every message, so a run that stops mid-batch never skips or repeats mail.
 * Each response reports what was processed and how much backlog remains, so repeated "Scan Inbox Now" clicks
 * (or chained cron hops) clear the history; after that, runs only see mail newer than the last synced UID.
 * Message-IDs already in EmailDeal are never imported twice (covers moved / re-delivered mail and UIDVALIDITY resets).
 */
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";
import { prisma } from "./db";
import { loadMandate } from "./mandate";
import { computeDrive } from "./geo";
import { domainOf, platformName } from "./sources";
import { INTERNAL_DOMAINS, analyzeEmail, bestBodyText, cleanBody } from "./email-analyze";
import { ADDRESS_HISTORY_KEY, cleanEmail, trimHistory, type AddressHistory, type IgnoredAddress } from "./email-clean";
import { candidateLinks, fetchLinkedText, locationFromDocs, pdfText } from "./extractors/location-deep";
import { CORE_STATES } from "./criteria";
import { cappedJson, clampText, LIMITS, sanitizeDeep, sanitizeText } from "./limits";
import { dedupeKey } from "./deals";
import { emailFingerprintTombstone, fingerprintTombstone, isTombstoned, messageTombstone } from "./cim-tracker";

const STATUS_KEY = "emailScan.status";
const CURSOR_KEY = "emailScan.cursor";
const LOCK_KEY = "emailScan.lock";
/** Whole request (connect → logout) stays under this. */
const REQUEST_BUDGET_MS = Number(process.env.EMAIL_SCAN_BUDGET_MS ?? 240_000);
/** Stop starting new work this long before the budget ends (final DB writes + logout). */
const RESERVE_MS = 5_000;
const BATCH = 25; // messages per IMAP FETCH
/** Messages handled per invocation (the cursor in AppMeta resumes exactly where this stops). */
const MAX_PER_RUN = 100;
/** Only the first part of each message is downloaded — headers + text body; attachments are listed, not fetched. */
const SOURCE_SLICE = 384 * 1024;
const DRIVE_TIMEOUT_MS = 5_000;

/** Header-only pre-filter: internal mail, calendar traffic and bounces never reach body / attachment parsing. */
const CALENDAR_SUBJECT = /^\s*(?:(?:re|fw|fwd)\s*:\s*)*(?:(?:updated )?invitation|accepted|declined|tentatively accepted|tentative|canceled|cancelled|meeting (?:request|canceled|cancelled))\b\s*:/i;
const NOISE_SENDER = /^(?:calendar-notification|mailer-daemon|postmaster|no-?reply@(?:accounts|calendar)\.)|@(?:calendar|accounts)\.google\.com$/i;
export function headerSkip(senderEmail: string | null, subject: string): boolean {
  const dom = senderEmail?.split("@")[1] ?? "";
  if (dom && INTERNAL_DOMAINS.some((d) => dom === d || dom.endsWith(`.${d}`))) return true;
  return CALENDAR_SUBJECT.test(subject) || NOISE_SENDER.test(senderEmail ?? "");
}

export interface ScanStatus {
  at: string; // when the scan ran
  ok: boolean;
  trigger: string;
  mailbox: string | null;
  durationMs: number;
  processed: number; // messages processed by this run (new + backlog)
  newMessages: number; // stored this run (excludes Message-IDs already on file)
  newDeals: number;
  relevant: number; // new Strong / Partial Fit deals
  /** Messages still to scan: unscanned new mail + historical backlog. 0 = inbox fully synced. */
  remaining: number;
  backlogRemaining: number;
  totalInMailbox: number;
  /** Highest UID processed — later runs only look above it (plus any backlog). */
  lastUid: number | null;
  /** Skipped by the header pre-filter (internal / calendar / bounce) or already on file */
  skipped?: number;
  duplicates?: number;
  hasMore?: boolean;
  /** Broker office addresses kept out of the deal fields this run: how many, and the latest few to spot-check */
  ignoredAddresses?: { count: number; samples: IgnoredAddress[] };
  error?: string;
}

interface Cursor {
  mailbox: string;
  uidValidity: string;
  high: number; // every UID in [low, high] is processed
  low: number;
}

export function imapConfig() {
  const host = process.env.IMAP_HOST?.trim();
  const user = process.env.IMAP_USER?.trim();
  const pass = process.env.IMAP_PASS;
  const port = Number(process.env.IMAP_PORT || 993);
  if (!host || !user || !pass) return null;
  const secure = process.env.IMAP_SECURE ? process.env.IMAP_SECURE !== "false" : port === 993;
  return { host, user, pass, port, secure, mailbox: process.env.IMAP_MAILBOX?.trim() || "INBOX" };
}

async function readMeta<T>(key: string): Promise<T | null> {
  const row = await prisma.appMeta.findUnique({ where: { key } });
  try {
    return row ? (JSON.parse(row.value) as T) : null;
  } catch {
    return null;
  }
}
const writeMeta = (key: string, v: unknown) => prisma.appMeta.upsert({ where: { key }, create: { key, value: JSON.stringify(v) }, update: { value: JSON.stringify(v) } });

export const getScanStatus = () => readMeta<ScanStatus>(STATUS_KEY);

/** Lease in AppMeta so a cron run and a "Scan Inbox Now" click never scan at the same time. */
async function acquireLock(ms: number): Promise<boolean> {
  const until = new Date(Date.now() + ms).toISOString();
  try {
    await prisma.appMeta.create({ data: { key: LOCK_KEY, value: until } });
    return true;
  } catch {
    const row = await prisma.appMeta.findUnique({ where: { key: LOCK_KEY } });
    if (!row || row.value > new Date().toISOString()) return false; // held and not expired
    const r = await prisma.appMeta.updateMany({ where: { key: LOCK_KEY, value: row.value }, data: { value: until } });
    return r.count === 1;
  }
}
const releaseLock = () => prisma.appMeta.delete({ where: { key: LOCK_KEY } }).catch(() => undefined);

function friendlyError(e: unknown): string {
  const err = e as { message?: string; authenticationFailed?: boolean; code?: string; responseText?: string };
  if (err.authenticationFailed || /auth|login|credentials/i.test(err.responseText ?? err.message ?? ""))
    return "Mailbox rejected the login — check IMAP_USER / IMAP_PASS (and that IMAP access is enabled for this mailbox).";
  if (err.code === "ENOTFOUND") return `IMAP host not found — check IMAP_HOST.`;
  if (err.code === "ECONNREFUSED" || err.code === "ETIMEDOUT" || /timeout/i.test(err.message ?? "")) return "Couldn't reach the IMAP server — check IMAP_HOST / IMAP_PORT.";
  return (err.message ?? String(e)).slice(0, 300);
}

/** text/plain (preferred) or text/html body part that isn't an attachment, plus attachment file names. */
function walkStructure(node: MessageStructureObject | undefined, acc = { plain: null as string | null, html: null as string | null, files: [] as string[], pdfs: [] as string[] }) {
  if (!node) return acc;
  const file = node.dispositionParameters?.filename ?? node.parameters?.name;
  if (node.disposition === "attachment" || (file && !node.type.startsWith("text/"))) {
    if (file) acc.files.push(file);
    if (file && /\.pdf$/i.test(file) && node.part) acc.pdfs.push(node.part);
  } else if (node.type === "text/plain" && !acc.plain && node.part) acc.plain = node.part;
  else if (node.type === "text/html" && !acc.html && node.part) acc.html = node.part;
  node.childNodes?.forEach((c) => walkStructure(c, acc));
  return acc;
}

async function streamToString(stream: NodeJS.ReadableStream, max = 1_000_000): Promise<string> {
  let out = "";
  for await (const chunk of stream) {
    out += typeof chunk === "string" ? chunk : (chunk as Buffer).toString("utf8");
    if (out.length > max) break;
  }
  return out;
}

/** Control characters (mangled 8-bit headers, NULs) never belong in a stored subject or body. */
const ctl = (s: string) => sanitizeText(s).replace(/ {2,}/g, " ");

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

export async function scanInbox(trigger: "manual" | "cron"): Promise<ScanStatus> {
  const started = Date.now();
  const cfg = imapConfig();
  const prev = await getScanStatus();
  const status: ScanStatus = {
    at: new Date(started).toISOString(), ok: false, trigger, mailbox: cfg?.user ?? null, durationMs: 0,
    processed: 0, skipped: 0, duplicates: 0, newMessages: 0, newDeals: 0, relevant: 0,
    remaining: prev?.remaining ?? 0, backlogRemaining: prev?.backlogRemaining ?? 0, totalInMailbox: prev?.totalInMailbox ?? 0, lastUid: prev?.lastUid ?? null,
  };
  if (!cfg) {
    status.error = "Mailbox not connected — set IMAP_HOST, IMAP_USER and IMAP_PASS in Vercel → Settings → Environment Variables.";
    await writeMeta(STATUS_KEY, status);
    return status;
  }
  if (!(await acquireLock(REQUEST_BUDGET_MS + 30_000))) return { ...(prev ?? status), ok: false, error: "A scan is already running — try again in a minute." };

  const deadline = started + REQUEST_BUDGET_MS - RESERVE_MS;
  const client = new ImapFlow({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: { user: cfg.user, pass: cfg.pass }, logger: false, connectionTimeout: 12_000, greetingTimeout: 8_000, socketTimeout: 30_000 });
  const mailboxKey = `${cfg.user}/${cfg.mailbox}`;
  let cursor: Cursor | null = null;
  try {
    await loadMandate();
    const history = (await readMeta<AddressHistory>(ADDRESS_HISTORY_KEY)) ?? {};
    const ignored: IgnoredAddress[] = [];
    const sources = await prisma.source.findMany({ select: { name: true, url: true } });
    const knownFirms = sources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) }));

    await client.connect();
    const lock = await client.getMailboxLock(cfg.mailbox);
    try {
      const box = client.mailbox && typeof client.mailbox === "object" ? client.mailbox : null;
      const uidValidity = String(box?.uidValidity ?? "0");
      const all = ((await client.search({ all: true }, { uid: true })) || []).sort((a, b) => a - b);
      const maxUid = all.length ? all[all.length - 1] : 0;

      // Cursor: reuse when it belongs to this mailbox + UIDVALIDITY; otherwise everything present is backlog.
      const saved = await readMeta<Cursor>(CURSOR_KEY);
      cursor = saved && saved.mailbox === mailboxKey && saved.uidValidity === uidValidity ? saved : { mailbox: mailboxKey, uidValidity, high: maxUid, low: maxUid + 1 };
      const c = cursor;

      const fresh = all.filter((u) => u > c.high); // new since last sync — oldest first keeps `high` contiguous
      const backlog = all.filter((u) => u < c.low).reverse(); // history — newest first
      const queue: { uid: number; kind: "new" | "backlog" }[] = [...fresh.map((uid) => ({ uid, kind: "new" as const })), ...backlog.map((uid) => ({ uid, kind: "backlog" as const }))];
      status.totalInMailbox = all.length;

      const idOf = (m: FetchMessageObject) => sanitizeText(m.envelope?.messageId?.trim() || "") || `${mailboxKey}:${uidValidity}:${m.uid}`;
      let qi = 0;
      while (qi < queue.length && qi < MAX_PER_RUN && Date.now() < deadline - 2_000) {
        const batch = queue.slice(qi, Math.min(qi + BATCH, MAX_PER_RUN));
        // 1) headers only (envelope) — cheap; 2) bodies just for what survives the From / Subject pre-filter
        const heads = await client.fetchAll(batch.map((b) => b.uid).join(","), { uid: true, envelope: true }, { uid: true });
        const headByUid = new Map(heads.map((m) => [m.uid, m]));
        const known = new Set(
          (await prisma.emailDeal.findMany({ where: { messageId: { in: heads.map(idOf) } }, select: { messageId: true } })).map((r) => r.messageId),
        );
        const skipUid = new Set<number>();
        for (const h of heads) {
          const f = h.envelope?.from?.[0];
          if (known.has(idOf(h))) { status.duplicates = (status.duplicates ?? 0) + 1; skipUid.add(h.uid); }
          else if (headerSkip(f?.address?.toLowerCase() ?? null, h.envelope?.subject ?? "")) { status.skipped = (status.skipped ?? 0) + 1; skipUid.add(h.uid); }
        }
        const wanted = batch.filter((b) => headByUid.has(b.uid) && !skipUid.has(b.uid)).map((b) => b.uid);
        const fetched = wanted.length
          ? await client.fetchAll(wanted.join(","), { uid: true, envelope: true, internalDate: true, size: true, bodyStructure: true, source: { maxLength: SOURCE_SLICE } }, { uid: true })
          : [];
        const byUid = new Map(fetched.map((m) => [m.uid, m]));

        for (const item of batch) {
          if (Date.now() > deadline) break;
          const m = byUid.get(item.uid);
          if (m) {
            const r = await processMessage(client, m, idOf(m), mailboxKey, knownFirms, deadline, history).catch((err) => {
              console.warn(`email-scan: skipped UID ${item.uid}: ${String((err as Error).message ?? err).slice(0, 200)}`);
              return null;
            });
            if (r) {
              status.newMessages++;
              if (r.isDeal) status.newDeals++;
              if (r.relevant) status.relevant++;
              ignored.push(...r.ignored);
            }
          }
          // advance the cursor past this UID (also for expunged / already-imported messages)
          if (item.kind === "new") c.high = Math.max(c.high, item.uid);
          else c.low = Math.min(c.low, item.uid);
          status.processed++;
          qi++;
        }
        await Promise.all([writeMeta(CURSOR_KEY, c), writeMeta(ADDRESS_HISTORY_KEY, trimHistory(history))]); // persist progress after every batch
        status.ignoredAddresses = { count: ignored.length, samples: ignored.slice(-25).reverse() };
      }

      const freshLeft = all.filter((u) => u > c.high).length;
      status.backlogRemaining = all.filter((u) => u < c.low).length;
      status.remaining = freshLeft + status.backlogRemaining;
      status.hasMore = status.remaining > 0;
      status.lastUid = c.high || null;
    } finally {
      lock.release();
    }
    await client.logout().catch(() => undefined);
    status.ok = true;
  } catch (e) {
    status.ok = false;
    status.error = friendlyError(e);
    client.close();
  } finally {
    if (cursor) await writeMeta(CURSOR_KEY, cursor).catch(() => undefined);
    status.durationMs = Date.now() - started;
    await writeMeta(STATUS_KEY, status).catch(() => undefined);
    await releaseLock();
  }
  return status;
}

/** Parse, analyze and store one message. Returns null when another run stored it first. */
async function processMessage(
  client: ImapFlow,
  m: FetchMessageObject,
  messageId: string,
  mailboxKey: string,
  knownFirms: { name: string; domain: string | null }[],
  deadline: number,
  history: AddressHistory,
): Promise<{ isDeal: boolean; relevant: boolean; ignored: IgnoredAddress[] } | null> {
  const env = m.envelope;
  const from = env?.from?.[0];
  let subject = env?.subject ?? "";
  let senderName = from?.name || null;
  let senderEmail = from?.address?.toLowerCase() || null;
  let text = "";
  const parts = walkStructure(m.bodyStructure);
  const attachments = parts.files;
  try {
    if (m.source?.length) {
      // A truncated source still parses: headers + leading text parts are complete; cut-off attachments are ignored.
      const p = await simpleParser(m.source);
      subject = p.subject ?? subject;
      senderName = p.from?.value[0]?.name || senderName;
      senderEmail = p.from?.value[0]?.address?.toLowerCase() || senderEmail;
      text = bestBodyText(p.text, typeof p.html === "string" ? p.html : null);
    }
    // Text part lies beyond the slice (e.g. huge inline images first): fetch just that part.
    if (!text.trim() && (parts.plain || parts.html) && Date.now() + 3_000 < deadline) {
      const dl = await client.download(String(m.uid), (parts.plain ?? parts.html)!, { uid: true, maxBytes: 1_000_000 });
      if ("content" in dl && dl.content) {
        const raw = await streamToString(dl.content);
        text = parts.plain ? cleanBody(raw) : bestBodyText(null, raw);
      }
    }
  } catch {
    // unreadable body — keep the headers, the detector will flag it
  }

  subject = ctl(subject).trim();
  senderName = senderName ? ctl(senderName).trim() : null;
  text = ctl(text);

  senderEmail = senderEmail ? sanitizeText(senderEmail) : null;
  const clean = cleanEmail({ subject, senderName, senderEmail, text }, history);
  const input = { subject, senderName, senderEmail, text, clean, attachments: attachments.map(sanitizeText) };
  let a = analyzeEmail(input, { knownFirms });
  // Undisclosed location on a deal: look inside the first attached PDF (≤3 pages) and the linked listing page (5 s, no login walls)
  let docLoc: ReturnType<typeof locationFromDocs> = null;
  if (a.isDeal && !a.parsed.state && !a.parsed.locationText && Date.now() + 12_000 < deadline) {
    try {
      const texts: string[] = [];
      if (parts.pdfs[0]) {
        const dl = await withTimeout(client.download(String(m.uid), parts.pdfs[0], { uid: true, maxBytes: 3_000_000 }), 8_000);
        if (dl && "content" in dl && dl.content) {
          const chunks: Buffer[] = [];
          for await (const c of dl.content) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
          texts.push(pdfText(Buffer.concat(chunks)));
        }
      }
      docLoc = locationFromDocs(texts);
      for (const url of docLoc ? [] : candidateLinks(`${a.parsed.listingUrl ?? ""}\n${clean.text}`)) {
        docLoc = locationFromDocs([await fetchLinkedText(url)]);
        if (docLoc) break;
      }
    } catch {
      /* best effort — Undisclosed stays the last resort */
    }
    if (docLoc) {
      input.clean = { ...clean, text: `${clean.text}\nLocation: ${docLoc.locationText.replace(/\s*\(from doc\)$/, "")}` };
      a = analyzeEmail(input, { knownFirms });
      a.parsed.locationText = docLoc.locationText;
      a.geography = docLoc.locationText;
    }
  }
  // Drive time decides the geography pillar (Strong Fit needs it) — only for in-footprint deals, time-boxed.
  if (a.isDeal && Date.now() + DRIVE_TIMEOUT_MS < deadline && (CORE_STATES as readonly string[]).includes(a.parsed.state ?? "")) {
    const drive = await withTimeout(computeDrive(a.parsed), DRIVE_TIMEOUT_MS).catch(() => null);
    if (drive?.driveMinutes != null) a = analyzeEmail(input, { knownFirms, drive });
  }
  if (docLoc) {
    a.parsed.locationText = docLoc.locationText; // keep the "(from doc)" hint through the re-score
    a.geography = docLoc.locationText;
  }

  a = sanitizeDeep(a); // parsed fields, digest items and rationale feed the JSON columns — clean them before stringifying
  const p = a.parsed;
  const received = new Date(m.internalDate ?? env?.date ?? Date.now());
  const bulk = a.emailType === "BULK_DEALBOOK";
  // Already added to the CIM Tracker (same Message-ID, the same deal re-sent, or the same email content): keep the
  // record, but dismissed. Same fingerprint inputs as promoteEmailDeal builds for the pipeline deal.
  const fp = a.isDeal && !bulk
    ? dedupeKey({ brokerFirm: a.brokerFirm, revenue: p.revenue, ebitda: p.ebitda, cashFlow: p.cashFlow, askingPrice: p.askingPrice, city: p.city, locationText: p.locationText ?? a.geography, title: a.title?.slice(0, LIMITS.title) || subject.slice(0, 500) || "(no subject)" })
    : null;
  const inCimTracker = a.isDeal && (await isTombstoned([messageTombstone(messageId), fingerprintTombstone(fp), emailFingerprintTombstone(a.fingerprint)]).catch(() => false));
  // Re-blast / reminder / forward of a deal already on file (new Message-ID, same content): fold it into that row
  const original = a.isDeal && a.fingerprint && !inCimTracker
    ? await prisma.emailDeal.findFirst({ where: { dealFingerprint: a.fingerprint, duplicateOfId: null }, orderBy: { receivedAt: "asc" }, select: { id: true, receivedAt: true, lastRepeatAt: true } })
    : null;
  const flag = inCimTracker ? `Already added to the CIM Tracker — ${a.flagReason}` : original ? `Re-sent copy of an email already on file — ${a.flagReason}` : a.flagReason;
  const keepDetail = a.isDeal && !original;
  const rawData = {
        messageId,
        subject: subject.slice(0, 500) || "(no subject)",
        senderName: senderName?.slice(0, 200) ?? null,
        senderEmail,
        receivedAt: received,
        snippet: clampText(text.replace(/\s+/g, " "), LIMITS.snippet),
        // the message as received, as plain text: never the stripped version, and for every email, so it can be processed again if the rules change
        bodyText: clampText(text, LIMITS.bodyText),
        attachments: attachments.length ? JSON.stringify(attachments.slice(0, 20)) : null,
        isDeal: a.isDeal,
        flagReason: flag.slice(0, 500),
        extractedTitle: a.title?.slice(0, LIMITS.title) ?? null,
        brokerFirm: a.brokerFirm,
        sector: a.isDeal && !bulk ? p.sector : null,
        subVertical: a.isDeal && !bulk ? p.subVertical : null,
        geography: a.isDeal ? a.geography : null,
        // a dealbook's figures belong to its listings (digestJson), not to one row's columns
        revenue: a.isDeal && !bulk ? p.revenue : null,
        ebitda: a.isDeal && !bulk ? p.ebitda : null,
        cashFlow: a.isDeal && !bulk ? p.cashFlow : null,
        askingPrice: a.isDeal && !bulk ? p.askingPrice : null,
        fitScore: a.fitScore,
        fitRationale: a.isDeal ? JSON.stringify(a.reasons) : null,
        parsedJson: keepDetail ? cappedJson({ ...p }) : null,
        emailType: a.emailType,
        listingCount: a.listingCount,
        typeSummary: a.typeSummary?.slice(0, 200) ?? null,
        digestJson: a.emailType === "BULK_DEALBOOK" && keepDetail ? cappedJson({ items: a.items }, LIMITS.digestJson) : a.emailType === "NEWSLETTER" ? JSON.stringify({ highlights: a.highlights }) : null,
        dealFingerprint: a.fingerprint,
        duplicateOfId: original?.id ?? null,
        status: inCimTracker || original ? "Dismissed" : "New",
        mailbox: mailboxKey,
  };
  // JSON columns are built from already-sanitized values (see `a` below); every plain string column is cleaned here
  const JSON_COLS = new Set(["attachments", "fitRationale", "parsedJson", "digestJson"]);
  const data = Object.fromEntries(Object.entries(rawData).map(([k, v]) => [k, typeof v === "string" && !JSON_COLS.has(k) ? sanitizeText(v) : v])) as typeof rawData;
  const created = await prisma.emailDeal
    .create({ data })
    .catch((e: { code?: string }) => {
      if (e.code === "P2002") return null; // imported a moment ago by a concurrent run
      console.warn(`email-scan: skipped one malformed email (${messageId.slice(0, 80)}): ${String((e as Error).message ?? e).slice(0, 200)}`);
      return null;
    });
  if (created && original) {
    const latest = original.lastRepeatAt && original.lastRepeatAt > received ? original.lastRepeatAt : received;
    await prisma.emailDeal.update({ where: { id: original.id }, data: { repeatCount: { increment: 1 }, lastRepeatAt: latest } });
  }
  if (!created) return null;
  return { isDeal: a.isDeal && !original, relevant: a.isDeal && a.fitScore !== "Low Fit" && !inCimTracker && !original, ignored: clean.ignored };
}
