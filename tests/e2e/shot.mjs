// Usage: node tests/e2e/shot.mjs <script.js-module-path|none> out-prefix
import { chromium } from "/tmp/pw/node_modules/playwright/index.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const dist = path.resolve("dist");
const server = http.createServer((req, res) => {
  const u = req.url.split("?")[0]; const f = path.join(dist, u === "/" ? "index.html" : u);
  if (!fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html" : "application/octet-stream" });
  fs.createReadStream(f).pipe(res);
}).listen(0);
const port = server.address().port;

const scenarioFile = process.argv[2];
const scenario = (await import(path.resolve(scenarioFile))).default;
const browser = await chromium.launch({ ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const ctx = await browser.newContext({ viewport: scenario.viewport ?? { width: 1280, height: 720 }, hasTouch: !!scenario.touch, isMobile: !!scenario.touch, userAgent: scenario.ua });
const page = await ctx.newPage();
const logs = [];
page.on("console", (m) => { logs.push(`[${m.type()}] ${m.text()}`); });
page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}\n${e.stack}`));
await page.goto(`http://localhost:${port}/?manual=1`);
try {
  await scenario.run(page, { shot: async (name) => { await page.screenshot({ path: `/tmp/shots/${name}.png` }); console.log("shot", name); }, logs });
} catch (e) { console.log("SCENARIO ERROR", e.message); }
console.log(logs.filter((l) => !l.includes("GPU stall") && !l.includes("swiftshader")).slice(0, 25).join("\n"));
await browser.close();
server.close();
