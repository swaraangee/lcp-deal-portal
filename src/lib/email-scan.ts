/**
 * Acquisitions-inbox scanner (Intermedia Exchange / Outlook / any IMAP server). Server-only.
 *
 * Reads IMAP_HOST / IMAP_PORT (993) / IMAP_USER / IMAP_PASS (+ optional IMAP_MAILBOX, IMAP_SECURE). Each run looks at
 * messages since the last completed scan (first run: last 7 days), skips Message-IDs already in EmailDeal, and
 * stores every new message — deal teasers with their parsed fields and fit score, everything else flagged as
 * "not a deal" with only a snippet. Time-boxed for serverless: whatever doesn't fit is picked up next run.
 */
import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";
import { prisma } from "./db";
import { loadMandate } from "./mandate";
import { computeDrive } from "./geo";
import { domainOf, platformName } from "./sources";
import { analyzeEmail, bestBodyText, cleanBody } from "./email-analyze";
import { CORE_STATES } from "./criteria";

const STATUS_KEY = "emailScan.status";
const LOCK_KEY = "emailScan.lock";
const FIRST_SCAN_DAYS = 7;
const MAX_LOOKBACK_DAYS = 30;
const BUDGET_MS = Number(process.env.EMAIL_SCAN_BUDGET_MS ?? 40_000);
const FULL_SOURCE_MAX = 2_500_000; // larger messages (PDF-heavy teasers): fetch only the text part
const DRIVE_TIMEOUT_MS = 6_000;

export interface ScanStatus {
  at: string; // when the scan ran
  ok: boolean;
  trigger: string;
  mailbox: string | null;
  scanned: number; // messages looked at this run
  newMessages: number;
  newDeals: number;
  relevant: number; // new Strong / Partial Fit deals
  remaining: number; // left for the next run (time budget)
  error?: string;
  /** Messages received after this were fully processed — the next run starts here. */
  cursor: string | null;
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

export async function getScanStatus(): Promise<ScanStatus | null> {
  const row = await prisma.appMeta.findUnique({ where: { key: STATUS_KEY } });
  try {
    return row ? (JSON.parse(row.value) as ScanStatus) : null;
  } catch {
    return null;
  }
}

async function saveStatus(s: ScanStatus) {
  await prisma.appMeta.upsert({ where: { key: STATUS_KEY }, create: { key: STATUS_KEY, value: JSON.stringify(s) }, update: { value: JSON.stringify(s) } });
}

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
function walkStructure(node: MessageStructureObject | undefined, acc = { plain: null as string | null, html: null as string | null, files: [] as string[] }) {
  if (!node) return acc;
  const file = node.dispositionParameters?.filename ?? node.parameters?.name;
  if (node.disposition === "attachment" || (file && !node.type.startsWith("text/"))) {
    if (file) acc.files.push(file);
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
const ctl = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]+/g, " ").replace(/ {2,}/g, " ");

const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T | null> => Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);

export async function scanInbox(trigger: "manual" | "cron"): Promise<ScanStatus> {
  const cfg = imapConfig();
  const prev = await getScanStatus();
  const base: ScanStatus = { at: new Date().toISOString(), ok: false, trigger, mailbox: cfg?.user ?? null, scanned: 0, newMessages: 0, newDeals: 0, relevant: 0, remaining: 0, cursor: prev?.cursor ?? null };
  if (!cfg) {
    const s = { ...base, error: "Mailbox not connected — set IMAP_HOST, IMAP_USER and IMAP_PASS in Vercel → Settings → Environment Variables." };
    await saveStatus(s);
    return s;
  }
  if (!(await acquireLock(BUDGET_MS + 30_000))) return { ...(prev ?? base), error: "A scan is already running — try again in a minute." };

  const started = Date.now();
  const deadline = started + BUDGET_MS;
  const client = new ImapFlow({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: { user: cfg.user, pass: cfg.pass }, logger: false, connectionTimeout: 15_000, greetingTimeout: 10_000, socketTimeout: 45_000 });
  const status = { ...base };
  try {
    await loadMandate();
    const sources = await prisma.source.findMany({ select: { name: true, url: true } });
    const knownFirms = sources.map((s) => ({ name: platformName(s.name), domain: domainOf(s.url) }));

    // IMAP SINCE has day granularity: start one day before the cursor (duplicates are skipped by Message-ID).
    const floor = Date.now() - MAX_LOOKBACK_DAYS * 86_400_000;
    const since = new Date(Math.max(floor, prev?.cursor ? new Date(prev.cursor).getTime() - 86_400_000 : Date.now() - FIRST_SCAN_DAYS * 86_400_000));

    await client.connect();
    const lock = await client.getMailboxLock(cfg.mailbox);
    try {
      const uids = (await client.search({ since }, { uid: true })) || [];
      const heads: FetchMessageObject[] = uids.length ? await client.fetchAll(uids.join(","), { envelope: true, internalDate: true, size: true, bodyStructure: true }, { uid: true }) : [];
      const idOf = (m: FetchMessageObject) => m.envelope?.messageId?.trim() || `${cfg.user}:${cfg.mailbox}:${m.uid}:${new Date(m.internalDate ?? 0).getTime()}`;
      const known = new Set(
        (await prisma.emailDeal.findMany({ where: { messageId: { in: heads.map(idOf) } }, select: { messageId: true } })).map((r) => r.messageId),
      );
      const fresh = heads.filter((m) => !known.has(idOf(m))).sort((a, b) => +new Date(b.internalDate ?? 0) - +new Date(a.internalDate ?? 0)); // newest first
      status.scanned = heads.length;

      let done = 0;
      for (const m of fresh) {
        if (Date.now() > deadline) break;
        const env = m.envelope;
        const from = env?.from?.[0];
        let subject = env?.subject ?? "";
        let senderName = from?.name || null;
        let senderEmail = from?.address?.toLowerCase() || null;
        let text = "";
        let attachments: string[] = [];
        try {
          if ((m.size ?? 0) <= FULL_SOURCE_MAX) {
            const full = await client.fetchOne(String(m.uid), { source: true }, { uid: true });
            if (full && full.source) {
              const p = await simpleParser(full.source);
              subject = p.subject ?? subject;
              senderName = p.from?.value[0]?.name || senderName;
              senderEmail = p.from?.value[0]?.address?.toLowerCase() || senderEmail;
              text = bestBodyText(p.text, typeof p.html === "string" ? p.html : null);
              attachments = p.attachments.map((a) => a.filename).filter((f): f is string => Boolean(f));
            }
          } else {
            const parts = walkStructure(m.bodyStructure);
            attachments = parts.files;
            const part = parts.plain ?? parts.html;
            if (part) {
              const dl = await client.download(String(m.uid), part, { uid: true });
              if ("content" in dl && dl.content) {
                const raw = await streamToString(dl.content);
                text = parts.plain ? cleanBody(raw) : bestBodyText(null, raw);
              }
            }
          }
        } catch {
          text = ""; // unreadable body — keep the headers, the detector will flag it
        }

        subject = ctl(subject).trim();
        senderName = senderName ? ctl(senderName).trim() : null;
        text = ctl(text);
        let a = analyzeEmail({ subject, senderName, senderEmail, text, attachments }, { knownFirms });
        // Drive time decides the geography pillar (Strong Fit needs it) — only for in-footprint deals, time-boxed.
        if (a.isDeal && Date.now() + DRIVE_TIMEOUT_MS < deadline && (CORE_STATES as readonly string[]).includes(a.parsed.state ?? "")) {
          const drive = await withTimeout(computeDrive(a.parsed), DRIVE_TIMEOUT_MS).catch(() => null);
          if (drive?.driveMinutes != null) a = analyzeEmail({ subject, senderName, senderEmail, text, attachments }, { knownFirms, drive });
        }

        const p = a.parsed;
        const created = await prisma.emailDeal
          .create({
            data: {
              messageId: idOf(m),
              subject: subject.slice(0, 500) || "(no subject)",
              senderName: senderName?.slice(0, 200) ?? null,
              senderEmail,
              receivedAt: new Date(m.internalDate ?? env?.date ?? Date.now()),
              snippet: text.replace(/\s+/g, " ").slice(0, 300) || null,
              bodyText: a.isDeal ? text : null, // non-deal mail: headers + snippet only
              attachments: attachments.length ? JSON.stringify(attachments.slice(0, 20)) : null,
              isDeal: a.isDeal,
              flagReason: a.flagReason.slice(0, 500),
              extractedTitle: a.title,
              brokerFirm: a.brokerFirm,
              sector: a.isDeal ? p.sector : null,
              subVertical: a.isDeal ? p.subVertical : null,
              geography: a.isDeal ? a.geography : null,
              revenue: a.isDeal ? p.revenue : null,
              ebitda: a.isDeal ? p.ebitda : null,
              cashFlow: a.isDeal ? p.cashFlow : null,
              askingPrice: a.isDeal ? p.askingPrice : null,
              fitScore: a.fitScore,
              fitRationale: a.isDeal ? JSON.stringify(a.reasons) : null,
              parsedJson: a.isDeal ? JSON.stringify(p) : null,
              status: "New",
              mailbox: `${cfg.user}/${cfg.mailbox}`,
            },
          })
          .catch((e: { code?: string }) => {
            if (e.code === "P2002") return null; // imported a moment ago by a concurrent run
            throw e;
          });
        done++;
        if (!created) continue;
        status.newMessages++;
        if (a.isDeal) status.newDeals++;
        if (a.isDeal && a.fitScore !== "Low Fit") status.relevant++;
      }
      status.remaining = fresh.length - done;
    } finally {
      lock.release();
    }
    await client.logout().catch(() => undefined);
    status.ok = true;
    // advance the cursor only when nothing was left behind, so a time-boxed run never skips mail
    if (status.remaining === 0) status.cursor = new Date(started).toISOString();
  } catch (e) {
    status.ok = false;
    status.error = friendlyError(e);
    client.close();
  } finally {
    await saveStatus(status).catch(() => undefined);
    await releaseLock();
  }
  return status;
}
