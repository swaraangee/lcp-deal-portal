/**
 * VP acquisitions inbox (acquisitions@valuep.com) → VpEmailDeal. Mirrors LCP Email Dealflow but with its own env vars,
 * cursor (VpMeta) and table — never touches the LCP inbox or EmailDeal. Server-only.
 *
 *   VP_IMAP_HOST, VP_IMAP_PORT (993), VP_EMAIL_USER, VP_EMAIL_PASS, VP_IMAP_MAILBOX (INBOX)
 *   optional second mailbox (e.g. gl@valuep.com): VP_EMAIL_USER_2, VP_EMAIL_PASS_2
 */
import { ImapFlow, type FetchMessageObject } from "imapflow";
import { simpleParser } from "mailparser";
import { prisma } from "@/lib/db";
import { bestBodyText } from "@/lib/email-analyze";
import { ADDRESS_HISTORY_KEY, cleanEmail, trimHistory, type AddressHistory, type IgnoredAddress } from "@/lib/email-clean";
import { LIMITS, sanitizeText } from "@/lib/limits";
import { extractCreFacts } from "./extract";
import { scoreVpDeal } from "./scoring";
import { readVpMeta, writeVpMeta } from "./meta";

export const VP_INBOX_HINT = "Connect acquisitions@valuep.com: set VP_IMAP_HOST, VP_EMAIL_USER and VP_EMAIL_PASS in Vercel → Settings → Environment Variables, then redeploy.";
const FIRST_RUN_DAYS = 7;
const MAX_PER_RUN = 80;

export function vpImapAccounts() {
  const host = process.env.VP_IMAP_HOST?.trim();
  if (!host) return [];
  const port = Number(process.env.VP_IMAP_PORT || 993);
  const secure = process.env.VP_IMAP_SECURE ? process.env.VP_IMAP_SECURE !== "false" : port === 993;
  const mailbox = process.env.VP_IMAP_MAILBOX?.trim() || "INBOX";
  const pairs: [string | undefined, string | undefined][] = [
    [process.env.VP_EMAIL_USER, process.env.VP_EMAIL_PASS],
    [process.env.VP_EMAIL_USER_2, process.env.VP_EMAIL_PASS_2],
  ];
  return pairs.filter(([u, p]) => u?.trim() && p).map(([user, pass]) => ({ host, port, secure, mailbox, user: user!.trim(), pass: pass! }));
}

export interface VpInboxResult {
  ok: boolean;
  configured: boolean;
  error?: string;
  processed: number;
  imported: number;
  deals: number;
  accounts: string[];
  /** Broker office addresses kept out of the property field */
  ignored: IgnoredAddress[];
}

const DEAL_SUBJECT = /\b(offering memorandum|\bom\b|for sale|new listing|just listed|exclusive|investment sale|price (reduction|improvement)|asking|off[- ]market|units?|cap rate|noi|portfolio|mixed[- ]use|multifamily|industrial|retail)\b/i;
const NOT_DEAL = /\b(unsubscribe from (this|our) newsletter|webinar|market report|newsletter|out of office|automatic reply|undeliverable|invoice|receipt)\b/i;

/** Scans each configured mailbox for new mail since its cursor (first run: last 7 days). Never throws. */
export async function scanVpInbox(deadline: number): Promise<VpInboxResult> {
  const accounts = vpImapAccounts();
  const res: VpInboxResult = { ok: true, configured: accounts.length > 0, processed: 0, imported: 0, deals: 0, accounts: accounts.map((a) => a.user), ignored: [] };
  if (!accounts.length) return { ...res, ok: false, error: VP_INBOX_HINT };
  const errors: string[] = [];
  const history = (await readVpMeta<AddressHistory>(ADDRESS_HISTORY_KEY)) ?? {};
  for (const acc of accounts) {
    if (Date.now() > deadline - 5_000) break;
    const client = new ImapFlow({ host: acc.host, port: acc.port, secure: acc.secure, auth: { user: acc.user, pass: acc.pass }, logger: false, connectionTimeout: 12_000, greetingTimeout: 8_000, socketTimeout: 30_000 });
    const key = `imap:${acc.user}/${acc.mailbox}`;
    try {
      await client.connect();
      const lock = await client.getMailboxLock(acc.mailbox);
      try {
        const box = client.mailbox && typeof client.mailbox === "object" ? client.mailbox : null;
        const uidValidity = String(box?.uidValidity ?? "0");
        const saved = await readVpMeta<{ uidValidity: string; high: number }>(key);
        const cursor = saved && saved.uidValidity === uidValidity ? saved : null;
        const uids = ((cursor ? await client.search({ uid: `${cursor.high + 1}:*` }, { uid: true }) : await client.search({ since: new Date(Date.now() - FIRST_RUN_DAYS * 86_400_000) }, { uid: true })) || [])
          .filter((u) => !cursor || u > cursor.high)
          .sort((a, b) => a - b)
          .slice(0, MAX_PER_RUN);
        let high = cursor?.high ?? 0;
        for (const uid of uids) {
          if (Date.now() > deadline - 3_000) break;
          const m = await client.fetchOne(String(uid), { uid: true, envelope: true, internalDate: true, source: { maxLength: 400_000 } }, { uid: true });
          if (m) {
            const r = await storeMessage(m, `${acc.user}/${acc.mailbox}`, history).catch(() => null);
            if (r) {
              res.imported++;
              if (r.isDeal) res.deals++;
              res.ignored.push(...r.ignored);
            }
          }
          high = Math.max(high, uid);
          res.processed++;
        }
        await Promise.all([writeVpMeta(key, { uidValidity, high }), writeVpMeta(ADDRESS_HISTORY_KEY, trimHistory(history))]);
      } finally {
        lock.release();
      }
      await client.logout().catch(() => undefined);
    } catch (e) {
      client.close();
      const err = e as { authenticationFailed?: boolean; code?: string; message?: string };
      errors.push(`${acc.user}: ${err.authenticationFailed ? "login rejected — check VP_EMAIL_USER / VP_EMAIL_PASS" : err.code === "ENOTFOUND" ? "VP_IMAP_HOST not found" : (err.message ?? String(e)).slice(0, 200)}`);
    }
  }
  if (errors.length) Object.assign(res, { ok: false, error: errors.join(" · ") });
  return res;
}

async function storeMessage(m: FetchMessageObject, mailbox: string, history: AddressHistory): Promise<{ isDeal: boolean; ignored: IgnoredAddress[] } | null> {
  const messageId = sanitizeText(m.envelope?.messageId?.trim() || "") || `${mailbox}:${m.uid}`;
  if (await prisma.vpEmailDeal.findUnique({ where: { messageId }, select: { id: true } })) return null;
  let subject = m.envelope?.subject ?? "";
  let senderName = m.envelope?.from?.[0]?.name || null;
  let senderEmail = m.envelope?.from?.[0]?.address?.toLowerCase() || null;
  let text = "";
  let attachments: string[] = [];
  if (m.source?.length) {
    const p = await simpleParser(m.source);
    subject = p.subject ?? subject;
    senderName = p.from?.value[0]?.name || senderName;
    senderEmail = p.from?.value[0]?.address?.toLowerCase() || senderEmail;
    text = bestBodyText(p.text, typeof p.html === "string" ? p.html : null);
    attachments = (p.attachments ?? []).map((a) => a.filename).filter((f): f is string => Boolean(f));
  }
  subject = sanitizeText(subject).slice(0, 500);
  text = sanitizeText(text).slice(0, LIMITS.bodyText);
  const clean = cleanEmail({ subject, senderName, senderEmail, text }, history); // `text` itself is stored untouched
  const facts = extractCreFacts(clean.text.slice(0, 8_000), subject);
  const signal = Boolean(facts.property && (facts.askPrice || facts.unitsOrSf || facts.capAtAsk || DEAL_SUBJECT.test(subject))) || (DEAL_SUBJECT.test(subject) && Boolean(facts.askPrice));
  const isDeal = signal && !NOT_DEAL.test(`${subject}\n${text.slice(0, 600)}`);
  const score = scoreVpDeal({ ...facts, text: `${subject}\n${clean.text.slice(0, 4_000)}` });
  const domain = senderEmail?.split("@")[1] ?? null;
  const firm = senderName && /(realty|real estate|advisors|properties|capital|group|partners|associates|brokerage|commercial)/i.test(senderName) ? senderName : domain?.split(".").slice(-2, -1)[0] ?? null;
  await prisma.vpEmailDeal.create({
    data: {
      messageId, subject: subject || "(no subject)", senderName, senderEmail,
      receivedAt: new Date(m.envelope?.date ?? m.internalDate ?? Date.now()),
      snippet: text.slice(0, 300), bodyText: text, attachments: attachments.length ? JSON.stringify(attachments.slice(0, 20)) : null,
      isDeal, flagReason: isDeal ? null : facts.property ? "No price / size / cap signal" : clean.ignored.length ? "No property address found (only the broker's office address)" : "No property address found",
      extractedProperty: facts.property, brokerFirm: firm, asset: facts.asset, region: facts.region,
      unitsOrSf: facts.unitsOrSf, askPrice: facts.askPrice, noi: facts.noi, capAtAsk: facts.capAtAsk,
      mandateFit: score.fit, gateReason: score.gateReason, mailbox,
    },
  });
  return { isDeal, ignored: clean.ignored };
}
