import { readFileSync, readdirSync } from "node:fs";
for (const f of readdirSync(".")) {
  if (!f.endsWith(".ltgauge")) continue;
  const t = readFileSync(f,"utf8");
  const i = t.toLowerCase().indexOf("haltech");
  if (i>=0) console.log(f, "->", JSON.stringify(t.slice(Math.max(0,i-90), i+60)));
}
