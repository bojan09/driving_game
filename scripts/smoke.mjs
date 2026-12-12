// End-to-end smoke test against the static export in ./out.
// Boots the game in headless Chromium, starts a new game, drives forward and
// fails on any page error / console error or if the car does not move.
//
//   npm run build && npm run smoke            (screenshots -> ./smoke-shots)
//
// Requires Playwright with a Chromium build available (`npx playwright install chromium`).
import http from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { createRequire } from "node:module";

// Playwright is not a project dependency (keeps installs small); resolve it
// from the project, NODE_PATH or a global install.
const { chromium } = createRequire(import.meta.url)("playwright");

const ROOT = join(process.cwd(), "out");
const SHOTS = join(process.cwd(), process.env.SMOKE_SHOTS ?? "smoke-shots");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".wasm": "application/wasm", ".json": "application/json", ".webmanifest": "application/manifest+json", ".txt": "text/plain", ".ico": "image/x-icon", ".woff2": "font/woff2" };

if (!existsSync(join(ROOT, "index.html"))) {
  console.error("out/index.html missing — run `npm run build` first.");
  process.exit(1);
}
mkdirSync(SHOTS, { recursive: true });

const server = http.createServer((req, res) => {
  let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let file = join(ROOT, p);
  if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!existsSync(file)) {
    res.writeHead(404);
    return res.end("not found");
  }
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${server.address().port}/`;

const errors = [];
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

const fail = async (msg) => {
  console.error(`SMOKE FAIL: ${msg}`);
  for (const e of errors) console.error("  " + e);
  await page.screenshot({ path: join(SHOTS, "failure.png") }).catch(() => {});
  await browser.close();
  server.close();
  process.exit(1);
};

const phase = () => page.evaluate(() => window.__game?.store.get().phase ?? "none");
const waitPhase = async (want, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if ((await phase()) === want) return;
    if (errors.length) return fail(`error while waiting for ${want}`);
    await page.waitForTimeout(250);
  }
  await fail(`timed out waiting for phase "${want}" (now "${await phase()}")`);
};

try {
  const t0 = Date.now();
  await page.goto(url);
  await waitPhase("menu", 180_000);
  console.log(`booted to menu in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SHOTS, "1-menu.png") });

  await page.getByRole("button", { name: /Explore the world|Continue/ }).first().click();
  await waitPhase("playing", 10_000);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SHOTS, "2-on-foot.png") });

  await page.evaluate(() => window.__game.debug.enter());
  await page.waitForTimeout(800);
  const driving = await page.evaluate(() => window.__game.debug.state().driving);
  if (!driving) await fail("could not enter vehicle");

  await page.keyboard.down("KeyW");
  await page.waitForTimeout(8000);
  const st = await page.evaluate(() => ({ ...window.__game.debug.state(), hud: window.__game.store.get().speedKmh }));
  await page.screenshot({ path: join(SHOTS, "3-driving.png") });
  await page.keyboard.up("KeyW");
  console.log(`after 8s throttle: hud ${st.hud} km/h, fps ${st.fps.toFixed?.(1) ?? st.fps}, pos ${st.pos.map((v) => v.toFixed(1)).join(",")}`);
  if (st.hud < 15) await fail(`car too slow after 8s throttle (${st.hud} km/h)`);

  await page.evaluate(() => window.__game.openPanel("map"));
  await page.waitForTimeout(800);
  await page.screenshot({ path: join(SHOTS, "4-map.png") });
  await page.evaluate(() => window.__game.closePanel());

  await page.evaluate(() => {
    window.__game.debug.setTime(21);
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: join(SHOTS, "5-night.png") });

  if (errors.length) await fail("errors during play");
  console.log("SMOKE OK");
} catch (e) {
  await fail(e instanceof Error ? e.stack : String(e));
}
await browser.close();
server.close();
