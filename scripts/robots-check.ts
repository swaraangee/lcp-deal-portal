import { robotsAllows } from "../src/lib/robots";
(async () => { for (const u of process.argv.slice(2)) console.log((await robotsAllows(u)) ? "ALLOW   " : "DISALLOW", u); process.exit(0); })();
