import type { DealInput } from "./deals";
import { parseMoney } from "./format";
import { clampText, LIMITS } from "./limits";

const MONEY_FIELDS = ["revenue", "ebitda", "cashFlow", "askingPrice"] as const;
const TEXT_FIELDS = [
  "title", "summary", "sector", "subVertical", "rawText", "sourceId", "sourcePlatform", "listingUrl", "address", "city", "state", "zip", "locationText",
  "brokerFirm", "contactName", "workPhone", "directPhone", "email", "status", "passReason", "notes", "listingStatus",
] as const;

export function sanitize(body: Record<string, unknown>): DealInput {
  const out: Record<string, unknown> = {};
  for (const f of TEXT_FIELDS) {
    if (f in body) {
      const v = body[f];
      out[f] = typeof v === "string" ? v.trim() || null : v == null ? null : String(v);
    }
  }
  if (typeof out.rawText === "string") out.rawText = clampText(out.rawText, LIMITS.rawText);
  if (typeof out.summary === "string") out.summary = clampText(out.summary, LIMITS.summary);
  for (const f of MONEY_FIELDS) if (f in body) out[f] = parseMoney(body[f] as string | number | null);
  if ("movedToCimTracker" in body) out.movedToCimTracker = body.movedToCimTracker === true || body.movedToCimTracker === "true";
  return out as DealInput;
}

