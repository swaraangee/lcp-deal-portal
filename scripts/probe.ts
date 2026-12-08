/** Probe candidate listing URLs: does the generic extractor find listings (HTTP, then headless)? */
import { extractListings, loadPage, ScrapeContext } from "../src/lib/scrapers";

const urls = process.argv.slice(2);
const ctx = new ScrapeContext();
async function one(url: string) {
  const t = Date.now();
  for (const mode of ["never", "always"] as const) {
    try {
      const { html } = await loadPage(ctx, url, mode);
      const ls = extractListings(html, url, { key: "probe", firm: "probe" }, []);
      const blocked = /access denied|are you a robot|captcha|cf-chl|just a moment|pardon our interruption|request unsuccessful/i.test(html.slice(0, 20000));
      if (ls.length || mode === "always")
        return `${url}\n   [${mode === "never" ? "http" : "headless"}] ${ls.length} listings${blocked ? " (BOT WALL)" : ""} ${html.length}b ${Date.now() - t}ms :: ${ls.slice(0, 2).map((l) => `${l.title.slice(0, 50)} rev=${l.revenue} cf=${l.cashFlow} ask=${l.askingPrice}`).join(" || ")}`;
    } catch (e) {
      if (mode === "always") return `${url}\n   ERR ${(e as Error).message.slice(0, 120)}`;
    }
  }
  return url;
}
(async () => {
  for (let i = 0; i < urls.length; i += 4) {
    const out = await Promise.all(urls.slice(i, i + 4).map(one));
    out.forEach((o) => console.log(o));
  }
  await ctx.close();
})();
