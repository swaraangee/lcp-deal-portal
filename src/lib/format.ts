/** Display helpers — shared by client and server. */

export function fmtMoney(v?: number | null): string {
  if (v == null || Number.isNaN(v)) return "—";
  const a = Math.abs(v);
  if (a >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (a >= 1_000) return `$${Math.round(v / 1_000)}K`;
  return `$${Math.round(v)}`;
}

export function fmtPct(v?: number | null, digits = 1): string {
  if (v == null || Number.isNaN(v)) return "—";
  return `${(v * 100).toFixed(digits)}%`;
}

export function multiple(asking?: number | null, ebitda?: number | null): number | null {
  if (!asking || !ebitda || ebitda <= 0) return null;
  return asking / ebitda;
}

export function fmtMultiple(v?: number | null): string {
  return v == null ? "—" : `${v.toFixed(1)}x`;
}

export function fmtDrive(minutes?: number | null): string {
  if (minutes == null) return "—";
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

export function fmtDate(iso: string | Date): string {
  const d = new Date(iso);
  return d.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric" });
}

export function fmtDateTime(iso: string | Date): string {
  const d = new Date(iso);
  return d.toLocaleString("en-US", { month: "short", day: "2-digit", hour: "numeric", minute: "2-digit" });
}

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function relativeDay(iso: string | Date, now = new Date()): string {
  const days = Math.round((startOfDay(now).getTime() - startOfDay(new Date(iso)).getTime()) / 86_400_000);
  if (days <= 0) return "New Today";
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export function telHref(phone?: string | null): string | undefined {
  if (!phone) return undefined;
  const digits = phone.replace(/[^\d+x]/gi, "").replace(/x.*$/i, "");
  return digits ? `tel:${digits}` : undefined;
}

export function fmtPhone(phone?: string | null): string {
  if (!phone) return "—";
  const d = phone.replace(/\D/g, "");
  const ext = phone.match(/(?:x|ext\.?)\s*(\d+)/i)?.[1];
  const core = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  if (core.length >= 10) {
    const base = `(${core.slice(0, 3)}) ${core.slice(3, 6)}-${core.slice(6, 10)}`;
    return ext ? `${base} x${ext}` : base;
  }
  return phone;
}

/** Parses "$2.4M", "1,250,000", "950k", "3.1 million" → number. */
export function parseMoney(raw?: string | number | null): number | null {
  if (raw == null) return null;
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = raw.toLowerCase().replace(/\s+/g, " ").trim();
  if (!s || s === "—" || s === "-") return null;
  const mt = s.match(/(-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)\s*(mm|m\b|mil(?:lion)?|k\b|thousand|b\b|bn|billion)?/);
  if (!mt) return null;
  let n = parseFloat(mt[1].replace(/,/g, ""));
  if (!Number.isFinite(n)) return null;
  const unit = mt[2] ?? "";
  if (/^(mm|m|mil|million)/.test(unit)) n *= 1_000_000;
  else if (/^(k|thousand)/.test(unit)) n *= 1_000;
  else if (/^(b|bn|billion)/.test(unit)) n *= 1_000_000_000;
  return n;
}

export function cx(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}
