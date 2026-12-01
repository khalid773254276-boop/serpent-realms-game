// Usage: node tests/e2e/shot.mjs <scenario.mjs>
//
// Exit-code contract (this is what CI must rely on):
//   0  the scenario ran to completion with no failures
//   1  the scenario threw ("SCENARIO ERROR"), the page raised an uncaught exception, a promise
//      rejected, the harness itself failed, or arguments were unusable
//
// This used to log "SCENARIO ERROR" and still exit 0, so a failing scenario looked green to any
// caller that checked the exit code. Nothing else about the scenarios changed.
import { chromium } from "/tmp/pw/node_modules/playwright/index.mjs";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

let failed = false;
/** Record a failure: always flips the process exit code to non-zero. */
function recordFailure(label, detail) {
  failed = true;
  process.exitCode = 1;
  console.error(label, detail instanceof Error ? detail.stack ?? detail.message : detail);
}

// A rejected top-level await, a stray async callback, or anything else that escapes the harness
// must never leave the process looking successful.
process.on("uncaughtException", (e) => recordFailure("HARNESS UNCAUGHT EXCEPTION", e));
process.on("unhandledRejection", (e) => recordFailure("HARNESS UNHANDLED REJECTION", e));

const scenarioFile = process.argv[2];
if (!scenarioFile) {
  console.error("usage: node tests/e2e/shot.mjs <scenario.mjs>");
  process.exit(1);
}

const dist = path.resolve("dist");
const server = http
  .createServer((req, res) => {
    const u = req.url.split("?")[0];
    const f = path.join(dist, u === "/" ? "index.html" : u);
    if (!fs.existsSync(f)) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html" : "application/octet-stream" });
    fs.createReadStream(f).pipe(res);
  })
  .listen(0);
await new Promise((r) => server.once("listening", r));
const port = server.address().port;

let browser = null;
try {
  const scenario = (await import(path.resolve(scenarioFile))).default;
  if (!scenario || typeof scenario.run !== "function") {
    throw new Error(`scenario ${scenarioFile} does not export a default object with run()`);
  }

  browser = await chromium.launch({
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
  });
  const ctx = await browser.newContext({
    viewport: scenario.viewport ?? { width: 1280, height: 720 },
    hasTouch: !!scenario.touch,
    isMobile: !!scenario.touch,
    userAgent: scenario.ua,
  });
  const page = await ctx.newPage();
  const logs = [];
  page.on("console", (m) => {
    logs.push(`[${m.type()}] ${m.text()}`);
  });
  // An uncaught exception in the page is a real failure, not just log noise. Scenarios that
  // deliberately exercise an error path can opt out with `allowPageErrors: true`.
  page.on("pageerror", (e) => {
    logs.push(`[pageerror] ${e.message}\n${e.stack}`);
    if (!scenario.allowPageErrors) recordFailure("PAGE ERROR", e);
  });

  await page.goto(`http://localhost:${port}/?manual=1`);
  try {
    await scenario.run(page, {
      shot: async (name) => {
        await page.screenshot({ path: `/tmp/shots/${name}.png` });
        console.log("shot", name);
      },
      logs,
    });
  } catch (e) {
    recordFailure("SCENARIO ERROR", e);
  }
  console.log(logs.filter((l) => !l.includes("GPU stall") && !l.includes("swiftshader")).slice(0, 25).join("\n"));
} catch (e) {
  recordFailure("HARNESS ERROR", e);
} finally {
  if (browser) await browser.close().catch(() => {});
  server.close();
}

console.log(failed ? "RESULT: FAIL" : "RESULT: PASS");
