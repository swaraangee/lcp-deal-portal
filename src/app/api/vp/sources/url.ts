/** null = cleared, false = invalid, string = normalized http(s) URL. */
export function cleanUrl(v: unknown): string | null | false {
  if (v == null || (typeof v === "string" && !v.trim())) return null;
  let s = String(v).trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : false;
  } catch {
    return false;
  }
}
