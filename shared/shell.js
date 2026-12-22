// The shell every Puzzling game runs inside. It owns everything around the puzzle itself:
// which puzzle is showing (today's, a past day, or practice), the Past puzzles list,
// the How to play panel with its settings, the results screen, sharing, and saved scores.
//
// A game page calls Shell.init({...}) once. The shell opens straight into today's puzzle
// (or today's results if it was already played) and calls onStart(meta) when a game should
// begin: meta.mode is "daily" (with meta.items, meta.number, meta.date) or "practice".
// When the game ends it calls Shell.finish({ score, max, results, recap, meta }).
//
// Daily schedules live in <game>/daily-<year>.js and are loaded when needed.
(function () {
  const $ = id => document.getElementById(id);
  // The version this page was loaded with, read from this script's own ?v= (see tools/stamp.js).
  const SELF = document.currentScript ? document.currentScript.src : "";
  const VERSION = SELF ? (new URL(SELF).searchParams.get("v") || "") : "";
  const PAST_DAYS = 100;
  // The eight games in home-page order, so today's results can offer the next one not yet played.
  const GAMES = [["common-thread", "Common Thread"], ["whittle", "Whittle"], ["snowball", "Snowball"], ["tumble", "Tumble"], ["stowaway", "Stowaway"], ["soundalike", "Soundalike"], ["switcheroo", "Switcheroo"], ["three-of-a-kind", "Three of a Kind"], ["splice", "Splice"]];
  let cfg = null, schedules = {}, pending = {}, current = null, store = "", busy = false;
  // The day's puzzle on screen (in play or on its results), or null for random puzzles and the past list.
  // The header's share icon links to it.
  let shownDay = null;

  const pad = n => String(n).padStart(2, "0");
  const iso = d => d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
  const parseIso = s => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
  const dayOfYear = d => Math.round((d - new Date(d.getFullYear(), 0, 1)) / 864e5) + 1;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const fmtLong = d => d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  const fmtShort = d => d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const fmtTiny = d => d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])); }
  function read(key, fallback) { try { const v = localStorage.getItem(store + key); return v === null ? fallback : JSON.parse(v); } catch (e) { return fallback; } }
  function write(key, value) { try { localStorage.setItem(store + key, JSON.stringify(value)); } catch (e) {} }

  // ---- schedules ----
  function loadYear(y) {
    if (schedules[y] !== undefined) return Promise.resolve(schedules[y]);
    if (pending[y]) return pending[y];
    pending[y] = new Promise(resolve => {
      const s = document.createElement("script");
      s.src = "daily-" + y + ".js" + (VERSION ? "?v=" + VERSION : "");
      s.onload = () => { schedules[y] = (window.DAILY_SCHEDULE || {})[y] || null; resolve(schedules[y]); };
      s.onerror = () => { schedules[y] = null; resolve(null); };
      document.head.appendChild(s);
    });
    return pending[y];
  }
  function keyOf(p) { return window.PUZZLE_KEYS.KEYS[cfg.game](p); }
  function setFor(date) {
    const list = schedules[date.getFullYear()];
    if (!list) return null;
    const n = dayOfYear(date), keys = list[n - 1];
    if (!keys) return null;
    const byKey = {}; cfg.puzzles.forEach(p => { byKey[keyOf(p)] = p; });
    const items = keys.map(k => byKey[k]).filter(Boolean);
    if (items.length !== keys.length) return null;
    return { mode: "daily", date, iso: iso(date), number: n, items };
  }
  const recordOf = isoDate => read("daily:" + isoDate, null);
  function streak() {
    const t = today();
    let d = recordOf(iso(t)) ? t : addDays(t, -1), n = 0;
    while (recordOf(iso(d))) { n++; d = addDays(d, -1); }
    return n;
  }

  // ---- settings ----
  function timerOn() { return read("timer", true) !== false; }

  // ---- labels ----
  function label(meta) {
    if (!meta || meta.mode !== "daily") return "Random puzzles";
    return "No. " + meta.number + " · " + fmtShort(meta.date);
  }
  // The line under the title: what is showing, and links to the other two places to go.
  const PLACES = {
    today: ["Today’s puzzle", "./", () => openToday()],
    past: ["Past puzzles", "?past", () => showPast()],
    random: ["Random puzzles", "?practice", () => startGame({ mode: "practice" })]
  };
  function setDailyLine(text, places) {
    $("dailyText").innerHTML = text;
    $("links").innerHTML = places.map(k => '<a href="' + PLACES[k][1] + '" data-go="' + k + '">' + PLACES[k][0] + "</a>").join("");
    bindPlaces($("links"));
  }
  function bindPlaces(root) {
    root.querySelectorAll("[data-go]").forEach(a => { a.onclick = e => { e.preventDefault(); PLACES[a.dataset.go][2](); }; });
  }
  const lineFor = meta => meta && meta.mode === "daily" ? "<b>Daily No. " + meta.number + "</b> · " + esc(fmtShort(meta.date)) : "<b>Random puzzles</b>";

  // ---- screens ----
  function showGame(show) {
    document.querySelectorAll("[data-game-ui]").forEach(el => { el.hidden = !show; });
    $("shell").hidden = show;
  }
  function shellHTML(html) { showGame(false); $("shell").classList.remove("reveal"); $("shell").innerHTML = html; noDayNote(false); window.scrollTo(0, 0); }
  // When no schedule is served for today's year, the game falls back to random puzzles and says so
  // on screen, so the gap is noticed from the game rather than from the visit counter.
  function noDayNote(show) {
    const old = $("noday"); if (old) old.remove();
    if (!show) return;
    const p = document.createElement("p");
    p.id = "noday"; p.className = "status note";
    p.textContent = "No daily puzzle is set for today yet, so here is a random set. Past puzzles and streaks pick up again once a schedule is in place.";
    $("shell").insertAdjacentElement("beforebegin", p);
  }

  function startGame(meta) {
    current = meta; shownDay = meta.mode === "daily" ? meta : null;
    history.replaceState(null, "", meta.mode === "daily" ? "?daily=" + meta.iso : "?practice");
    setDailyLine(lineFor(meta), meta.mode === "daily" ? ["past", "random"] : ["today", "past"]);
    noDayNote(!!meta.noDay);
    if (cfg.timed) return startCard(meta);
    showGame(true);
    busy = true;
    cfg.onStart(meta);
    window.scrollTo(0, 0);
    maybeHelp();
  }

  // Timed games show one card before the clock can start, so the rules are read first.
  function startCard(meta) {
    const t = cfg.timed;
    shellHTML('<div class="card"><small>' + (meta.mode === "daily" ? "Today’s puzzle · No. " + meta.number : "Random puzzles") + "</small>" +
      "<b>" + esc(t.title) + "</b><p>" + esc(t.rules) + "</p>" +
      '<label class="toggle"><span>Timer<small>Off means no clock and no penalties</small></span><input type="checkbox" id="timerToggle" role="switch"' + (timerOn() ? " checked" : "") + "></label>" +
      '<button class="primary" id="startBtn" type="button">Start</button></div>');
    $("timerToggle").onchange = e => write("timer", e.target.checked);
    $("startBtn").onclick = () => { showGame(true); busy = true; cfg.onStart(meta); window.scrollTo(0, 0); };
    $("startBtn").focus();
    noDayNote(!!meta.noDay); // the card's draw cleared it
    maybeHelp();
  }

  function showPast() {
    current = null; shownDay = null; busy = false;
    history.replaceState(null, "", "?past");
    const t = today(), years = [t.getFullYear()];
    if (dayOfYear(t) <= PAST_DAYS) years.push(t.getFullYear() - 1);
    setDailyLine("<b>Past puzzles</b> · the previous " + PAST_DAYS + " days", ["today", "random"]);
    Promise.all(years.map(loadYear)).then(() => {
      const rows = [];
      for (let i = 0; i <= PAST_DAYS; i++) {
        const d = addDays(t, -i), set = setFor(d);
        if (!set) continue;
        const r = recordOf(set.iso);
        rows.push('<li><a href="?daily=' + set.iso + '" data-daily="' + set.iso + '"' + (i === 0 ? ' class="today"' : "") + '><span class="n">No. ' + set.number + '</span><span class="d">' + (i === 0 ? "Today, " : "") + esc(fmtTiny(d)) + (d.getFullYear() !== t.getFullYear() ? ", " + d.getFullYear() : "") + '</span><span class="s' + (r ? " done" : "") + '">' + (r ? r.score + " / " + r.max : "Not played") + "</span></a></li>");
      }
      shellHTML('<p class="lead">Each day has its own set, numbered by the day of the year. Your score is kept beside any you have played. Tap a day to play it.</p>' +
        '<div class="row"><a class="btn" href="?practice" data-go="random">Play random puzzles instead</a></div>' +
        (rows.length ? '<ul class="days">' + rows.join("") + "</ul>" : '<p class="note">No daily puzzles are set up for this year yet.</p>') +
        '<div class="row"><a class="quiet btn" href="../">All games</a></div>');
      bindPlaces($("shell"));
      $("shell").querySelectorAll("[data-daily]").forEach(a => { a.onclick = e => { e.preventDefault(); openDate(a.dataset.daily); }; });
    });
  }

  // A day that has already been played opens on its results; Play it again starts it over.
  function openDate(isoDate) {
    const d = parseIso(isoDate);
    if (!d) return openToday();
    if (d > today()) return showPast();
    loadYear(d.getFullYear()).then(() => {
      const set = setFor(d);
      if (!set) return showPast();
      const r = recordOf(set.iso);
      if (r) return showResults(Object.assign({ meta: set, saved: true }, r));
      startGame(set);
    });
  }
  function openToday() {
    history.replaceState(null, "", "./");
    const t = today();
    loadYear(t.getFullYear()).then(() => {
      const set = setFor(t);
      if (!set) return startGame({ mode: "practice", noDay: true }); // no schedule for this year: random puzzles, and a note saying so
      const r = recordOf(set.iso);
      if (r) return showResults(Object.assign({ meta: set, saved: true }, r));
      startGame(set);
    });
  }

  // ---- the other games today ----
  // Every game saves under its own prefix in the same storage, so one game can see which of the
  // eight have today's score. Next game is the first one after this, in home-page order, that has not.
  const playedToday = folder => { try { return localStorage.getItem(folder.replace(/-/g, "") + ":daily:" + iso(today())) !== null; } catch (e) { return false; } };
  function nextGame() {
    const i = GAMES.findIndex(g => g[0] === cfg.game);
    for (let k = 1; k < GAMES.length; k++) { const g = GAMES[(i + k) % GAMES.length]; if (!playedToday(g[0])) return g; }
    return null;
  }
  const playedCount = () => GAMES.filter(g => playedToday(g[0])).length;

  // ---- results ----
  function squares(results, max) { return results.map(r => r === max ? "🟩" : r > 0 ? "🟨" : "⬜").join(""); }
  function shareText(res) {
    const meta = res.meta, head = cfg.title + " " + (meta && meta.mode === "daily" ? "No. " + meta.number + " · " + fmtTiny(meta.date) : "random puzzles");
    const link = /^https?:$/.test(location.protocol) ? "\n" + location.origin + location.pathname : "";
    return head + "\n" + res.score + "/" + res.max + " " + squares(res.results, cfg.max) + link;
  }
  function share(res, btn) {
    const text = shareText(res);
    const done = () => { btn.textContent = "Copied"; setTimeout(() => { btn.textContent = "Share"; }, 1600); };
    if (navigator.share) { navigator.share({ text }).catch(() => {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, () => fallback(text));
    else fallback(text);
    function fallback(t) { const ta = document.createElement("textarea"); ta.value = t; ta.readOnly = true; ta.style.cssText = "width:100%;margin-top:8px;font:inherit;font-size:0.85rem;padding:8px;border-radius:10px;border:1px solid var(--line);background:var(--surface);color:var(--ink)"; btn.parentNode.insertAdjacentElement("afterend", ta); ta.select(); }
  }

  function showResults(res, animate) {
    const meta = res.meta, daily = meta && meta.mode === "daily";
    busy = !daily;
    current = null; shownDay = daily ? meta : null;
    history.replaceState(null, "", daily ? "?daily=" + meta.iso : "?practice");
    setDailyLine(lineFor(meta), daily ? ["past", "random"] : ["today", "past"]);
    const ratio = res.score / res.max;
    const verdict = ratio === 1 ? "A perfect game." : ratio >= 0.7 ? "A strong game." : ratio >= 0.4 ? "A fair game." : (daily ? "A tough one. Tomorrow’s is different." : "A tough one. The next set is different.");
    const saved = daily ? (res.first ? "Saved as your score for " + (meta.iso === iso(today()) ? "today" : "this day") + "." : "Your first score for this puzzle is the one that is kept.") : "Random puzzle scores are not saved.";
    const pips = res.results.map((r, i) => '<span class="pip ' + (r === cfg.max ? "full" : r > 0 ? "half" : "zero") + '" style="animation-delay:' + (0.15 + i * 0.2) + 's"></span>').join("");
    const isToday = daily && meta.iso === iso(today());
    const run = isToday ? streak() : 0;
    // On today's results the main step is the next of the eight games, so a player can go round
    // them all without returning to the collection page (which a saved app makes awkward).
    const nx = isToday ? nextGame() : null, done = isToday ? playedCount() : 0;
    const tally = isToday ? (done >= GAMES.length ? "All " + GAMES.length + " games played today." : done + " of " + GAMES.length + " games played today.") : "";
    shellHTML('<div class="pips" aria-hidden="true">' + pips + "</div>" +
      '<div class="big"><span id="scoreNum">' + res.score + "</span> <small>/ " + res.max + "</small></div>" +
      '<p class="lead">' + verdict + "</p>" +
      (run >= 2 ? '<p class="streakRow"><span class="streak">' + run + " days in a row</span></p>" : "") +
      '<p class="status ' + (daily && res.first ? "good" : "note") + '">' + saved + (tally ? " " + tally : "") + "</p>" +
      '<ul class="recap">' + res.recap.map(r => "<li><span>" + esc(r[0]) + "</span><span>" + r[1] + (r[1] === 1 ? " pt" : " pts") + "</span></li>").join("") + "</ul>" +
      (nx ? '<a class="primary btn" id="nextGame" href="../' + nx[0] + '/">Next game · ' + esc(nx[1]) + "</a>" : "") +
      '<button class="' + (nx ? "" : "primary") + '" id="randomBtn" type="button">' + (daily ? "Play random puzzles" : "More random puzzles") + "</button>" +
      '<div class="row"><button id="shareBtn" type="button">Share</button><a class="btn" href="?past" data-go="past">Past puzzles</a></div>' +
      '<div class="row">' + (daily ? '<button class="quiet" id="againBtn" type="button">Play it again</button>' : '<a class="quiet btn" href="./" data-go="today">Today’s puzzle</a>') +
      (isToday && !nx ? '<a class="quiet btn" href="../">All games</a>' : "") + "</div>");
    $("randomBtn").onclick = () => startGame({ mode: "practice" });
    $("shareBtn").onclick = () => share(res, $("shareBtn"));
    if ($("againBtn")) $("againBtn").onclick = () => startGame(meta);
    bindPlaces($("shell"));
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (animate && !reduce) {
      $("shell").classList.add("reveal");
      $("shell").style.setProperty("--after", (0.3 + res.results.length * 0.2) + "s");
      const el = $("scoreNum"), total = res.score, ms = Math.max(400, Math.min(1200, res.results.length * 200)), t0 = performance.now();
      el.textContent = "0";
      (function tick() { const f = Math.min(1, (performance.now() - t0) / ms); el.textContent = Math.round(f * total); if (f < 1) requestAnimationFrame(tick); })();
    }
    ($("nextGame") || $("randomBtn")).focus();
  }

  // ---- How to play ----
  function buildHelp() {
    const h = cfg.how;
    $("help").innerHTML = "<h2>How to play</h2>" +
      '<p class="goal">' + esc(h.goal) + "</p>" +
      "<ul>" + h.steps.map(s => "<li>" + s + "</li>").join("") + "</ul>" +
      (h.example ? '<div class="example">' + h.example + "</div>" : "") +
      (cfg.timed ? '<h3>Settings</h3><div class="settings"><label class="toggle"><span>Timer<small>Off means no clock and no penalties. Applies from the next puzzle.</small></span><input type="checkbox" id="helpTimer" role="switch"></label></div>' : "") +
      '<div class="foot"><a href="../">All games</a><button class="primary" id="helpClose" type="button">Got it</button></div>' +
      (VERSION ? '<p class="ver">Version ' + esc(VERSION) + "</p>" : "");
    if ($("helpTimer")) $("helpTimer").onchange = e => { write("timer", e.target.checked); const t = $("timerToggle"); if (t) t.checked = e.target.checked; };
    $("helpClose").onclick = () => { $("help").close(); write("help-seen", true); const w = $("welcome"); if (w) w.remove(); document.body.classList.remove("first-visit"); };
  }
  function showHelp() {
    if ($("helpTimer")) $("helpTimer").checked = timerOn();
    $("help").showModal();
  }
  // A first visit gets a fuller Instructions block above the puzzle instead of a pop-up: the goal,
  // the example, and a Got it link. While it shows, the short instruction line stays hidden, so
  // there is one blue block, not two; Got it swaps in the short line. How to play still opens the panel.
  function maybeHelp() {
    if (read("help-seen", false) || $("welcome")) return;
    const h = cfg.how, card = document.createElement("div");
    card.id = "welcome"; card.className = "welcome";
    card.innerHTML = "<b>Instructions</b><p>" + esc(h.goal) + "</p>" + (h.example ? '<div class="example">' + h.example + "</div>" : "") +
      '<button class="link" id="welcomeClose" type="button">Got it</button>';
    $("shell").insertAdjacentElement("beforebegin", card);
    document.body.classList.add("first-visit");
    $("welcomeClose").onclick = () => { write("help-seen", true); card.remove(); document.body.classList.remove("first-visit"); };
  }

  // ---- staying up to date ----
  // A phone can keep an old copy of a game for a while, or bring back a tab without reloading it.
  // When the game is opened or brought back to the front, ask the site which version is current;
  // if it is newer and no puzzle is under way, reload. Each new version is tried once per tab,
  // so a page still being served from a cache can never loop.
  function checkForUpdate() {
    if (!VERSION || !window.fetch || busy) return;
    fetch(new URL("version.json", SELF).href + "?t=" + Date.now(), { cache: "no-store" })
      .then(r => r.ok ? r.json() : null)
      .then(j => {
        if (!j || !j.v || j.v === VERSION || busy) return;
        let tried = null; try { tried = sessionStorage.getItem("puzzling:reloaded-for"); } catch (e) {}
        if (tried === j.v) return;
        try { sessionStorage.setItem("puzzling:reloaded-for", j.v); } catch (e) {}
        location.reload();
      })
      .catch(() => {});
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkForUpdate(); });
  window.addEventListener("pageshow", e => { if (e.persisted) checkForUpdate(); });

  // ---- the ladder for the chain games (Whittle, Snowball, Switcheroo) ----
  // One column, one rung per word, read top to bottom: the start word, then each settled step
  // with its clue as a small label, then the live rung, which carries its own label, the clue on
  // the warm card (with the verb: "Take one letter away so it means"), the big tiles or keys, and
  // the one line of instruction or feedback under them. A thin rail with a dot per rung ties them.
  //   o.start   the start word
  //   o.steps   [[clue, word], ...]
  //   o.got     got[j] true for a step found, false for one lost
  //   o.step    how many steps are settled (0 to 3)
  //   o.live    null once the chain is settled, else { label, verb, clue, body, line }; verb and
  //             clue may be null before a timed game starts; body is the tiles (and keys or
  //             field); line is the status element under them
  //   o.just    the index of a step that was settled on this draw, so its rung can flash
  const smallTiles = w => '<div class="small">' + String(w).split("").map(ch => '<span class="t">' + esc(ch) + "</span>").join("") + "</div>";
  function chain(o) {
    let h = '<ol class="chain" aria-label="The ladder so far">';
    h += '<li class="rung start"><span class="rl">Start</span>' + smallTiles(o.start) + "</li>";
    for (let j = 0; j < o.step; j++) {
      h += '<li class="rung ' + (o.got[j] ? "got" : "lost") + (o.just === j ? " just" : "") + '"><span class="rl">Clue ' + (j + 1) + " · " + esc(o.steps[j][0]) + "</span>" + smallTiles(o.steps[j][1]) + "</li>";
    }
    if (o.live) {
      const L = o.live;
      h += '<li class="rung live"><span class="rl">' + esc(L.label) + "</span>" +
        (L.clue ? '<p class="clue"><span>' + esc(L.verb) + "</span><b>" + esc(L.clue) + "</b></p>" : "") +
        L.body + (L.line || "") + "</li>";
    }
    return h + "</ol>";
  }
  // "three letters to go", "two letters to go", "one more letter to go"
  function toGo(n, unit) { return n === 1 ? "one more " + unit + " to go" : (n === 2 ? "two" : n === 3 ? "three" : String(n)) + " " + unit + "s to go"; }

  // ---- the share icon in the header ----
  // One link per state, built from the page's canonical address (never location.href: the same
  // file is also served from github.io, and saved progress lives per address). A specific day's
  // puzzle, in play or on its results, gets the dated link, so it opens the same puzzle tomorrow.
  // Random puzzles and the past list get the plain address. The studio's other apps do the same.
  function shareLink() {
    const can = document.querySelector('link[rel="canonical"]');
    const base = can ? can.href : location.origin + location.pathname;
    if (shownDay) return { title: cfg.title + " · Daily No. " + shownDay.number, url: base + "?daily=" + shownDay.iso };
    return { title: cfg.title, url: base };
  }
  // On a phone the share sheet opens; otherwise the link is copied and a small toast says so.
  function shareThis() {
    const { title, url } = shareLink();
    if (navigator.share) { navigator.share({ title, url }).catch(() => {}); return; }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(() => toast("Link copied"), () => toast(url));
    else toast(url);
  }
  let toastTimer = 0;
  function toast(text) {
    let el = $("toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
    el.textContent = text; el.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
  }
  function buildShareIcon() {
    const help = $("helpBtn");
    if (!help || $("shareIcon")) return;
    const b = document.createElement("button");
    b.id = "shareIcon"; b.className = "share-btn"; b.type = "button"; b.setAttribute("aria-label", "Share a link to this puzzle");
    b.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4"/><path d="M6 11H5v9h14v-9h-1"/></svg>';
    b.onclick = shareThis;
    help.insertAdjacentElement("beforebegin", b);
  }

  // Give up asks for a second tap, so a stray touch cannot end a puzzle.
  function confirmGiveUp(btn, fn) {
    let armed = 0;
    btn.onclick = () => {
      if (armed) { clearTimeout(armed); armed = 0; btn.textContent = "Give up"; btn.classList.remove("confirm"); fn(); return; }
      btn.textContent = "Tap again to give up"; btn.classList.add("confirm");
      armed = setTimeout(() => { armed = 0; btn.textContent = "Give up"; btn.classList.remove("confirm"); }, 3000);
    };
  }

  // The day's score is written the moment the last puzzle settles, not when See your score is
  // tapped, so closing the game at that point loses nothing. finish() then shows the results
  // and still says "Saved as your score for today" for the score this game just wrote.
  let justSaved = null;
  function record(res) {
    const meta = res.meta;
    if (!meta || meta.mode !== "daily" || recordOf(meta.iso)) return false;
    write("daily:" + meta.iso, { score: res.score, max: res.max, results: res.results, recap: res.recap, at: Date.now() });
    justSaved = meta.iso;
    return true;
  }

  window.Shell = {
    init(settings) {
      cfg = settings;
      store = cfg.game.replace(/-/g, "") + ":";
      checkForUpdate();
      buildHelp();
      $("helpBtn").onclick = showHelp;
      buildShareIcon();
      const q = new URLSearchParams(location.search);
      if (q.has("past")) return showPast();
      if (q.has("practice")) return startGame({ mode: "practice" });
      if (q.get("daily")) return openDate(q.get("daily"));
      openToday();
    },
    finish(res) {
      const meta = res.meta;
      const first = record(res) || (meta && meta.mode === "daily" && justSaved === meta.iso);
      justSaved = null;
      showResults(Object.assign({ first }, res), true);
    },
    record,
    timerOn, label, showPast, showHelp, confirmGiveUp, streak, shareLink, chain, toGo, current: () => current
  };
})();
