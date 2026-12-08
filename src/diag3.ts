import fs from "fs";
import * as cheerio from "cheerio/slim";
process.stderr.write("imported\n");
const html = fs.readFileSync(process.argv[2], "utf8");
let s = Date.now();
const $ = cheerio.load(html);
process.stderr.write(`load ${Date.now()-s}ms\n`); s = Date.now();
$("script,style,noscript,svg,select,option,nav,footer,[role=navigation]").remove();
process.stderr.write(`remove ${Date.now()-s}ms, nodes ${$("body *").length}\n`);
