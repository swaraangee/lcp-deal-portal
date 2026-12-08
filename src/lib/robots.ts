/**
 * Minimal robots.txt check (User-agent: * group, longest-match Allow/Disallow).
 * The portal only reads public listing pages that a site's robots.txt permits.
 */
const cache = new Map<string, { rules: { allow: boolean; path: string }[]; at: number }>();
const TTL = 6 * 60 * 60 * 1000;

async function rulesFor(origin: string) {
  const hit = cache.get(origin);
  if (hit && Date.now() - hit.at < TTL) return hit.rules;
  let rules: { allow: boolean; path: string }[] = [];
  try {
    const res = await fetch(`${origin}/robots.txt`, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "LCP-Deal-Portal/1.0" } });
    if (res.ok) {
      const lines = (await res.text()).split(/\r?\n/).map((l) => l.replace(/#.*$/, "").trim());
      let inStar = false;
      let sawRuleInGroup = false;
      for (const line of lines) {
        const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
        if (!m) continue;
        const [, key, val] = m;
        const k = key.toLowerCase();
        if (k === "user-agent") {
          if (sawRuleInGroup) {
            inStar = false;
            sawRuleInGroup = false;
          }
          if (val.trim() === "*") inStar = true;
        } else if (k === "allow" || k === "disallow") {
          sawRuleInGroup = true;
          if (inStar && val) rules.push({ allow: k === "allow", path: val.trim() });
        }
      }
    }
  } catch {
    rules = []; // unreachable robots.txt → treat as no restrictions
  }
  cache.set(origin, { rules, at: Date.now() });
  return rules;
}

function matches(rulePath: string, path: string) {
  const anchored = rulePath.endsWith("$");
  const body = (anchored ? rulePath.slice(0, -1) : rulePath).split("*").map((p) => p.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}${anchored ? "$" : ""}`).test(path);
}

export async function robotsAllows(url: string): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  const rules = await rulesFor(u.origin);
  const path = u.pathname + u.search;
  let best: { allow: boolean; len: number } | null = null;
  for (const r of rules) {
    if (matches(r.path, path) && (!best || r.path.length > best.len || (r.path.length === best.len && r.allow))) best = { allow: r.allow, len: r.path.length };
  }
  return best ? best.allow : true;
}
