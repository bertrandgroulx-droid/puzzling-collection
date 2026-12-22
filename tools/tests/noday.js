// A year with no schedule: the game opens on random puzzles and says why, instead of switching silently.
const { chromium } = require("playwright");
const { serve, kit, check, done } = require("./serve.js");

(async () => {
  const { srv, base } = serve();
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 375, height: 667 } }); await kit(ctx);
  await ctx.route(/daily-\d{4}\.js/, r => r.fulfill({ status: 404, body: "" })); // as on 1 January with no file for the new year
  for (const g of ["splice", "whittle"]) {
    const page = await ctx.newPage(); const errors = []; page.on("pageerror", e => errors.push(e.message));
    await page.goto(base + g + "/"); await page.waitForTimeout(500);
    check(await page.$eval("#noday", e => e.textContent.startsWith("No daily puzzle is set for today yet")), g + ": the note says no daily puzzle is set");
    check(await page.$eval(".daily b", e => e.textContent === "Random puzzles"), g + ": the game opens on random puzzles");
    const s = await page.$("#startBtn"); if (s) await s.click(); await page.waitForTimeout(200);
    check(await page.$("#noday") !== null, g + ": the note stays while the random set is on screen");
    await page.click('a[data-go="past"]'); await page.waitForTimeout(300);
    check(await page.$("#noday") === null && await page.$eval(".note", e => e.textContent.includes("No daily puzzles are set up for this year yet")), g + ": the past list explains too, and the note is gone");
    check(errors.length === 0, g + ": no page errors");
    await page.close();
  }
  done(srv, browser);
})();
