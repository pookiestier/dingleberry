/* =========================================================
   Dingleberry League — shared helpers
   - Talks to the public Sleeper API (CORS-enabled, no key needed)
   - Loads local snapshots (data/players.json, data/history.json)
   - Renders the shared header/footer
   ========================================================= */
const LEAGUE_ID = "1326776708950401024";
const API = "https://api.sleeper.app/v1";
const COMMISH_USERNAME = "rudedog12"; // highlighted as "you" in tables

/* ---------- Fetch with a short sessionStorage cache ---------- */
const _inflight = new Map(); /* share one request when several loaders ask for the same URL at once */
function getJSON(url, opts) {
  if (!_inflight.has(url)) _inflight.set(url, _getJSON(url, opts).finally(() => _inflight.delete(url)));
  return _inflight.get(url);
}
async function _getJSON(url, { ttlMinutes = 5 } = {}) {
  const key = "dbl:" + url;
  try {
    const hit = JSON.parse(sessionStorage.getItem(key) || "null");
    if (hit && Date.now() - hit.t < ttlMinutes * 60e3) return hit.d;
  } catch (_) { /* ignore bad cache */ }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} loading ${url}`);
  const data = await res.json();
  try { sessionStorage.setItem(key, JSON.stringify({ t: Date.now(), d: data })); } catch (_) { /* quota */ }
  return data;
}
const sleeper = (path, opts) => getJSON(API + path, opts);
const local = (path) => getJSON(path, { ttlMinutes: 60 });

/* ---------- Formatting ---------- */
const fmt = (n, d = 2) => (n == null || isNaN(n) ? "–" : Number(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pct = (n) => (n * 100).toFixed(1) + "%";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const recordStr = (w, l, t) => `${w}-${l}${t ? "-" + t : ""}`;
const $ = (sel) => document.querySelector(sel);
const ord = (n) => n + (["th", "st", "nd", "rd"][((n % 100) - 20) % 10] || ["th", "st", "nd", "rd"][n % 100] || "th");

function avatarUrl(avatarId) {
  if (!avatarId) return "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="#1b2334"/><text x="16" y="21" font-size="14" text-anchor="middle" fill="#8d97ad">?</text></svg>');
  return avatarId.startsWith("http") ? avatarId : `https://sleepercdn.com/avatars/thumbs/${avatarId}`;
}

/* A small "avatar + team name + owner" chip used everywhere */
/* link: true links the team name to its Team Info page */
function teamChip(t, { lg = false, sub, link = false, playoff = false, seed = null } = {}) {
  let name = link ? `<a class="tlink" href="team-info.html?team=${t.rosterId}">${esc(t.teamName)}</a>` : esc(t.teamName);
  const badge = playoff ? playoffBadge(t.rosterId) : "";
  if (badge && !link) name = `<span class="tn">${name}</span>`;
  return `<div class="team">
    <img class="avatar ${lg ? "lg" : ""}" src="${avatarUrl(t.avatar)}" alt="" loading="lazy">
    <div class="team-names"><span class="team-name">${seed != null ? pbSeedTag(seed) : ""}${name}${badge}</span>
    <span class="owner">${sub ?? "@" + esc(t.owner)}</span></div></div>`;
}

/* ---------- Core league data ---------- */
/* Returns { league, state, users, teams: Map(roster_id -> team), standings: [team] } */
async function loadLeague() {
  const [league, users, rosters, state] = await Promise.all([
    sleeper(`/league/${LEAGUE_ID}`),
    sleeper(`/league/${LEAGUE_ID}/users`),
    sleeper(`/league/${LEAGUE_ID}/rosters`),
    sleeper(`/state/nfl`, { ttlMinutes: 1.5 }),
  ]);
  const userById = Object.fromEntries(users.map((u) => [u.user_id, u]));
  const teams = new Map();
  for (const r of rosters) {
    const u = userById[r.owner_id] || {};
    const s = r.settings || {};
    teams.set(r.roster_id, {
      rosterId: r.roster_id,
      ownerId: r.owner_id,
      owner: u.display_name || "Open slot",
      teamName: (u.metadata && u.metadata.team_name) || `Team ${u.display_name || r.roster_id}`,
      avatar: (u.metadata && u.metadata.avatar) || u.avatar,
      wins: s.wins || 0, losses: s.losses || 0, ties: s.ties || 0,
      pf: (s.fpts || 0) + (s.fpts_decimal || 0) / 100,
      pa: (s.fpts_against || 0) + (s.fpts_against_decimal || 0) / 100,
      maxPf: (s.ppts || 0) + (s.ppts_decimal || 0) / 100,
      players: r.players || [], starters: r.starters || [], taxi: r.taxi || [], reserve: r.reserve || [],
      isMe: u.display_name === COMMISH_USERNAME,
    });
  }
  return { league, state, users, teams, standings: sortStandings([...teams.values()]) };
}

/* Standings: win% first, then points for (Sleeper's default tiebreak) */
function sortStandings(list) {
  const wp = (t) => { const g = t.wins + t.losses + t.ties; return g ? (t.wins + t.ties / 2) / g : 0; };
  return [...list].sort((a, b) => wp(b) - wp(a) || b.pf - a.pf);
}

/* The week whose scores are "done": current week minus one during the season, the championship week after it */
function lastCompletedWeek(state, league) {
  const ph = seasonPhase(state, league);
  if (ph === "done") return (league.settings.playoff_week_start || 15) + 2;
  if (ph === "pre") return 0;
  return Math.max(0, currentWeek(state, league) - 1);
}

/* ---------- One "current week" rule for every page ----------
   Sleeper's state.week flips to the next week on Tuesday. (state.display_week is the week Sleeper's own
   app shows and lags a day or so behind, so the site never uses it.) */
function currentWeek(state, league) {
  const last = (league.settings.playoff_week_start || 15) + 2;
  if (league.status === "complete" || state.season > league.season) return last;
  if (state.season < league.season || state.season_type === "pre" || state.season_type === "off") return 1;
  return Math.min(Math.max(1, state.week || 1), last);
}
/* Where the current league's season stands (one rule for every "Live" / "current" label on the site):
     "pre"  - before Week 1 (offseason, draft, NFL preseason)
     "live" - regular season Week 1 through the championship week (playoff_week_start + 2)
     "done" - after the championship week: Sleeper marks the league complete, state.week moves past the
              championship week (it flips on Tuesday), or the NFL moves on to its postseason/offseason. */
function seasonPhase(state, league) {
  const last = (league.settings.playoff_week_start || 15) + 2;
  if (league.status === "complete" || state.season > league.season) return "done";
  if (state.season < league.season || state.season_type === "pre" || ["pre_draft", "drafting"].includes(league.status)) return "pre";
  if (state.season_type === "regular") return (state.week || 1) > last ? "done" : "live";
  return "done"; // NFL postseason/offseason of the same season = fantasy season over
}
/* Suffix for season dropdowns: "(live)" only while the season is actually being played */
const seasonOptSuffix = (s) => s.complete ? "" : s.phase === "live" ? " (live)" : s.phase === "pre" ? " (upcoming)" : "";
const inLeagueSeason = (state, league) => seasonPhase(state, league) === "live";

/* ---------- Per-matchup game status (Upcoming / Live / Final) ----------
   NFL game status comes from Sleeper's schedule feed (undocumented; fields week, status
   pre_game | in_game | complete, home, away, date). A fantasy matchup is
     Upcoming  until any starter on either team has kicked off,
     Live      once any starter's game has started, until
     Final     every starter's game on both teams is complete.
   Empty slots and starters on a bye count as done. If the feed fails, fall back to "any points = Live". */
const NFL_SCHEDULE = (season) => `https://api.sleeper.app/schedule/nfl/regular/${season}`;
async function loadNflWeek(season, week) {
  try {
    const all = await getJSON(NFL_SCHEDULE(season), { ttlMinutes: 2 });
    if (!Array.isArray(all)) return null;
    const games = new Map();
    for (const g of all) if (+g.week === +week && g.home && g.away) { games.set(g.home, g.status); games.set(g.away, g.status); }
    return games.size ? games : null;
  } catch (_) { return null; }
}
/* How a side's starters stand: pre = game not started, live = game in progress, done = complete/bye/empty */
function startersProgress(row, players, games) {
  const out = { pre: 0, live: 0, done: 0, kicked: 0 };
  const allDone = [...games.values()].every((st) => st === "complete");
  for (const id of row.starters || []) {
    if (!id || id === "0") { out.done++; continue; }
    const team = players[id] ? players[id].t : /^[A-Z]{2,3}$/.test(id) ? id : undefined; // team DEF ids are the team code
    if (team === undefined) { if (allDone) out.done++; else out.pre++; continue; } // unknown player: assume pending until the week ends
    const st = games.get(team);
    if (st === "pre_game") out.pre++;
    else if (st === "in_game") { out.live++; out.kicked++; }
    else if (st === "complete") { out.done++; out.kicked++; }
    else out.done++; // bye week or free agent
  }
  return out;
}
/* status of one matchup [a, b] (Sleeper matchup rows) in `week`, given the current week */
function matchupStatus(a, b, week, curWeek, players, games) {
  if (week < curWeek) return { status: "final" };
  if (week > curWeek) return { status: "upcoming" };
  if (!games || !players) return { status: (a.points || 0) > 0 || (b.points || 0) > 0 ? "live" : "upcoming", fallback: true };
  const A = startersProgress(a, players, games), B = startersProgress(b, players, games);
  const kicked = A.kicked + B.kicked, left = A.pre + A.live + B.pre + B.live;
  const status = !kicked ? "upcoming" : left ? "live" : "final";
  return { status, left: { [a.roster_id]: A, [b.roster_id]: B } };
}
const schStatusPillMini = (st) => st === "live" ? '<span class="pill live">Live</span>' : st === "upcoming" ? '<span class="pill">Upcoming</span>' : '<span class="pill final">Final</span>';

/* Game of the Week picks (data/gotw.json, written alongside each recap). Matched by roster_id pair, never by
   team name. Returns a lookup fn (season, week, ridA, ridB) -> pick | null; a missing/broken file means no picks. */
async function loadGotw() {
  let picks = [];
  try { picks = (await getJSON("data/gotw.json", { ttlMinutes: 10 })).picks || []; } catch { picks = []; }
  const by = new Map();
  for (const p of picks) {
    const k = `${p.season}-${p.week}`;
    if (!by.has(k) && Array.isArray(p.roster_ids) && p.roster_ids.length === 2) by.set(k, p); // first pick per week wins
  }
  return (season, week, a, b) => {
    const p = by.get(`${season}-${week}`);
    return p && p.roster_ids.includes(+a) && p.roster_ids.includes(+b) && +a !== +b ? p : null;
  };
}
const gotwHref = (p) => p && p.recap ? `power.html?recap=${encodeURIComponent(p.recap)}#recap` : "power.html#recap";
/* NFL teams on bye in a week: every team in the season's NFL schedule feed that has no game that week.
   Returns a Set of team abbreviations, or null if the feed can't be read. */
async function loadByeTeams(season, week) {
  try {
    const all = await getJSON(NFL_SCHEDULE(season), { ttlMinutes: 60 });
    if (!Array.isArray(all) || !all.length) return null;
    const teams = new Set(), playing = new Set();
    for (const g of all) { teams.add(g.home); teams.add(g.away); if (+g.week === +week) { playing.add(g.home); playing.add(g.away); } }
    if (!playing.size) return null; // week not in the NFL schedule (e.g. past Week 18)
    return new Set([...teams].filter((t) => t && !playing.has(t)));
  } catch (_) { return null; }
}

/* Fresh injury status for a list of players. data/players.json is a snapshot, so Team Info asks Sleeper for
   each rostered player's record (about 0.6 KB each; Sleeper's CDN refreshes them every 10 minutes) and caches
   it for 15 minutes in the browser. Returns { at: Date fetched, byId: { id: { inj, t } } }; players that fail
   to load are left out (the page falls back to the snapshot for them). */
async function loadLiveInjuries(ids) {
  const byId = {};
  const one = async (id) => {
    try {
      const p = await getJSON(`https://api.sleeper.app/players/nfl/${encodeURIComponent(id)}`, { ttlMinutes: 15 });
      if (p && typeof p === "object") byId[id] = { inj: p.injury_status || null, t: p.team || null };
    } catch (_) { /* keep snapshot value */ }
  };
  const queue = [...new Set(ids)].filter((id) => /^\d+$/.test(id)); // team defenses (e.g. "BUF") have no injuries
  await Promise.all(Array.from({ length: 6 }, async () => { while (queue.length) await one(queue.shift()); }));
  return { at: new Date(), byId };
}
/* Sleeper injury_status -> compact tag */
const INJ_TAGS = {
  Questionable: ["Q", "q"], Doubtful: ["D", "d"], Out: ["O", "o"], IR: ["IR", "o"], PUP: ["PUP", "o"],
  Sus: ["SUS", "o"], NA: ["NA", "na"], DNR: ["DNR", "na"], COV: ["COV", "o"],
};
function injTag(status) {
  if (!status) return "";
  const [abbr, cls] = INJ_TAGS[status] || [String(status).slice(0, 3).toUpperCase(), "na"];
  return `<span class="inj-tag inj-${cls}" title="${esc(status)}">${esc(abbr)}</span>`;
}

/* Combine matchup statuses into one label for a week or a card */
const weekStatus = (list) => !list.length ? "upcoming" : list.every((s) => s === "final") ? "final" : list.every((s) => s === "upcoming") ? "upcoming" : "live";

/* Fetch all matchups for weeks 1..n of the current league: { week: [matchup rows] } */
async function loadMatchups(n) {
  const weeks = Array.from({ length: n }, (_, i) => i + 1);
  const all = await Promise.all(weeks.map((w) => sleeper(`/league/${LEAGUE_ID}/matchups/${w}`)));
  return Object.fromEntries(weeks.map((w, i) => [w, all[i]]));
}

/* Group a week's rows into head-to-head pairs [[a, b], ...] (rows without a matchup_id are skipped) */
function pairUp(rows) {
  const by = {};
  for (const r of rows || []) if (r.matchup_id != null) (by[r.matchup_id] ||= []).push(r);
  return Object.values(by).filter((p) => p.length === 2);
}
/* ---------- Playoff clinch / elimination markers ----------
   Computed in the browser from the same live Sleeper matchups the standings use (no auto-refresh).
   A marker is shown only when the result is guaranteed from wins, losses and ties alone: a tie on
   record is treated as still open, because points-for is not used as a tiebreak here. Remaining
   games may end in a win, loss or tie. In-progress weeks are ignored until every starter's NFL
   game is complete (partial scores are not treated as final).
   Markers, most specific first: #N = clinched seed N, BYE = clinched a first-round bye (but not a
   specific seed), IN = clinched a playoff spot, OUT = eliminated. Teams still in the race get no marker. */
let _poPending = null; /* shared in-flight compute */
let _poReady = null;   /* { season, week, byId: Map(rosterId -> { kind, label, title }) } */

function playoffBadge(rid, { season } = {}) {
  if (!_poReady) return "";
  if (season != null && String(season) !== String(_poReady.season)) return "";
  const m = _poReady.byId.get(+rid);
  return m ? `<span class="po-tag po-${esc(m.kind)}" title="${esc(m.title)}">${esc(m.label)}</span>` : "";
}
function playoffLegend() {
  return `<p class="note po-legend"><span class="po-legs">
    <span class="po-leg"><span class="po-tag po-seed">#1</span> clinched this seed</span>
    <span class="po-leg"><span class="po-tag po-bye">BYE</span> clinched a first-round bye</span>
    <span class="po-leg"><span class="po-tag po-in">IN</span> clinched playoffs</span>
    <span class="po-leg"><span class="po-tag po-out">OUT</span> eliminated</span>
  </span>
  <span class="po-leg-note">A marker appears only when the result is guaranteed no matter how the remaining regular-season games go. A tie on record stays open (points for is not used).</span></p>`;
}
async function loadPlayoffStatus(league, state) {
  if (_poReady && _poReady.season === league.season) return _poReady;
  if (!_poPending) _poPending = _computePlayoffStatus(league, state);
  try {
    _poReady = await _poPending;
    return _poReady;
  } catch (e) {
    console.error(e);
    _poPending = null;
    return { season: league.season, week: 0, byId: new Map() };
  }
}

function _poCombinations(arr, k) {
  const out = [];
  const rec = (start, acc) => {
    if (acc.length === k) { out.push(acc.slice()); return; }
    for (let i = start; i <= arr.length - (k - acc.length); i++) { acc.push(arr[i]); rec(i + 1, acc); acc.pop(); }
  };
  rec(0, []);
  return out;
}
function _poMaxFlow(edges, s, t) {
  const cap = new Map(), adj = new Map();
  const key = (u, v) => u + "\0" + v;
  const addAdj = (u, v) => { if (!adj.has(u)) adj.set(u, new Set()); adj.get(u).add(v); };
  for (const [u, v, c] of edges) {
    cap.set(key(u, v), (cap.get(key(u, v)) || 0) + c);
    addAdj(u, v); addAdj(v, u);
  }
  const get = (u, v) => cap.get(key(u, v)) || 0;
  const set = (u, v, x) => cap.set(key(u, v), x);
  let f = 0;
  for (;;) {
    const par = new Map([[s, null]]);
    const q = [s];
    for (let i = 0; i < q.length && !par.has(t); i++) {
      const u = q[i];
      for (const v of adj.get(u) || []) if (!par.has(v) && get(u, v) > 0) { par.set(v, u); q.push(v); }
    }
    if (!par.has(t)) return f;
    let b = Infinity, v = t;
    while (par.get(v) != null) { b = Math.min(b, get(par.get(v), v)); v = par.get(v); }
    v = t;
    while (par.get(v) != null) {
      const u = par.get(v);
      set(u, v, get(u, v) - b);
      set(v, u, get(v, u) + b);
      v = u;
    }
    f += b;
  }
}
/* Can every team i in T gain at least need[i] more points (win = 2, tie = 1)? */
function _poCanReach(games, T, need) {
  const E = []; let tot = 0;
  for (const i of T) {
    const req = need[i];
    if (req <= 0) continue;
    E.push(["t" + i, "k", req]); tot += req;
  }
  games.forEach(([a, b], g) => {
    if (!T.has(a) && !T.has(b)) return;
    E.push(["s", "g" + g, 2]);
    for (const x of [a, b]) if (T.has(x)) E.push(["g" + g, "t" + x, 2]);
  });
  return _poMaxFlow(E, "s", "k") >= tot;
}
/* Can every team in Sset be held to at most cap[i] more points? Games against outsiders can be dumped. */
function _poCanHold(games, Sset, cap) {
  if ([...Sset].some((i) => cap[i] < 0)) return false;
  const inner = games.filter(([a, b]) => Sset.has(a) && Sset.has(b));
  const E = [];
  inner.forEach(([a, b], g) => { E.push(["s", "g" + g, 2]); E.push(["g" + g, "t" + a, 2]); E.push(["g" + g, "t" + b, 2]); });
  for (const i of Sset) E.push(["t" + i, "k", cap[i]]);
  return _poMaxFlow(E, "s", "k") >= 2 * inner.length;
}
function _poStatusFor(pts, games, teams, N) {
  const cl = {}, el = {};
  for (const t of teams) {
    const others = teams.filter((o) => o !== t);
    let b = { ...pts }, rest = [];
    for (const [a, c] of games) {
      if (a === t) b[c] += 2;
      else if (c === t) b[a] += 2;
      else rest.push([a, c]);
    }
    cl[t] = !_poCombinations(others, N).some((T) => _poCanReach(rest, new Set(T), Object.fromEntries(T.map((i) => [i, b[t] - b[i]]))));
    b = { ...pts }; rest = [];
    for (const [a, c] of games) {
      if (a === t || c === t) b[t] += 2;
      else rest.push([a, c]);
    }
    const k = others.length - (N - 1);
    el[t] = !_poCombinations(others, k).some((S) => _poCanHold(rest, new Set(S), Object.fromEntries(S.map((i) => [i, b[t] - b[i]]))));
  }
  return [cl, el];
}

async function _computePlayoffStatus(league, state) {
  const season = league.season;
  const pws = league.settings.playoff_week_start || 15;
  const nPo = league.settings.playoff_teams || 6;
  const nBye = 2;
  const reg = pws - 1;
  const byId = new Map();
  const empty = { season, week: 0, byId };
  if (seasonPhase(state, league) === "pre") return empty;

  const cur = currentWeek(state, league);
  const scored = Math.max(lastCompletedWeek(state, league), league.settings.last_scored_leg || 0);
  const weeks = await loadMatchups(reg);

  /* For the current week, only count a game as final once every starter's NFL game is complete. */
  let curFinal = null;
  if (cur >= 1 && cur <= reg && scored < cur) {
    try {
      const [players, games] = await Promise.all([loadPlayers(), loadNflWeek(season, cur)]);
      curFinal = new Map();
      for (const [a, b] of pairUp(weeks[cur])) {
        const done = matchupStatus(a, b, cur, cur, players, games).status === "final";
        curFinal.set(a.roster_id + "-" + b.roster_id, done);
        curFinal.set(b.roster_id + "-" + a.roster_id, done);
      }
    } catch (_) { /* leave the current week as remaining */ }
  }

  const pts = {}, rec = {}, pf = {};
  const remaining = [];
  let lastFinal = 0;
  const isFinal = (w, a, b) => w < cur || w <= scored || !!(curFinal && curFinal.get(a + "-" + b));
  for (let w = 1; w <= reg; w++) {
    for (const [a, b] of pairUp(weeks[w] || [])) {
      const ra = a.roster_id, rb = b.roster_id;
      for (const id of [ra, rb]) {
        if (pts[id] == null) { pts[id] = 0; rec[id] = [0, 0, 0]; pf[id] = 0; }
      }
      if (isFinal(w, ra, rb)) {
        const pa = a.points || 0, pb = b.points || 0;
        pf[ra] += pa; pf[rb] += pb;
        if (pa > pb) { pts[ra] += 2; rec[ra][0]++; rec[rb][1]++; }
        else if (pb > pa) { pts[rb] += 2; rec[rb][0]++; rec[ra][1]++; }
        else { pts[ra] += 1; pts[rb] += 1; rec[ra][2]++; rec[rb][2]++; }
        lastFinal = Math.max(lastFinal, w);
      } else {
        remaining.push([ra, rb]);
      }
    }
  }
  const teams = Object.keys(pts).map(Number);
  const mark = (id, kind, label, title) => { byId.set(id, { kind, label, title }); };

  if (!teams.length) return empty;
  if (!remaining.length) {
    /* Regular season is over: official seeds use win % then points for. */
    const wp = (t) => { const g = rec[t][0] + rec[t][1] + rec[t][2]; return g ? (rec[t][0] + rec[t][2] / 2) / g : 0; };
    const order = [...teams].sort((a, b) => wp(b) - wp(a) || pf[b] - pf[a]);
    order.forEach((t, i) => {
      const seed = i + 1;
      if (seed <= nPo) {
        const bye = seed <= nBye ? " (and a first-round bye)" : "";
        mark(t, "seed", "#" + seed, `Clinched the ${ord(seed)} seed${bye}`);
      } else mark(t, "out", "OUT", "Eliminated from the playoffs");
    });
    return { season, week: lastFinal, byId };
  }

  const cl = {}, el = {};
  for (let N = 1; N <= nPo; N++) {
    const [c, e] = _poStatusFor(pts, remaining, teams, N);
    cl[N] = c; el[N] = e;
  }
  for (const t of teams) {
    let seed = null;
    for (let N = 1; N <= nPo; N++) {
      if (cl[N][t] && (N === 1 || el[N - 1][t])) { seed = N; break; }
    }
    if (el[nPo][t]) mark(t, "out", "OUT", "Eliminated from the playoffs");
    else if (seed) {
      const bye = seed <= nBye ? " (and a first-round bye)" : "";
      mark(t, "seed", "#" + seed, `Clinched the ${ord(seed)} seed${bye}`);
    } else if (cl[nBye][t]) mark(t, "bye", "BYE", "Clinched a first-round bye");
    else if (cl[nPo][t]) mark(t, "in", "IN", "Clinched a playoff spot");
  }
  return { season, week: lastFinal, byId };
}



let _players = null;
async function loadPlayers() {
  if (!_players) _players = await local("data/players.json");
  return _players;
}
const loadHistory = () => local("data/history.json");

/* Map Sleeper's detailed IDP positions onto the league's slot groups */
function slotPos(p) {
  if (!p) return "?";
  const pos = p.p;
  if (["DE", "DT", "DL"].includes(pos)) return "DL";
  if (["CB", "S", "DB", "SS", "FS"].includes(pos)) return "DB";
  if (["ILB", "OLB", "LB"].includes(pos)) return "LB";
  return pos || "?";
}

/* ---------- Shared header / footer ---------- */
const NAV = [
  ["index.html", "Home"],
  ["team-info.html", "Team Info"],
  ["schedule.html", "Schedule"],
  ["power.html", "Power Rankings"],
  ["history.html", "History"],
  ["rules.html", "Constitution"],
  ["dynasty.html", "Dynasty"],
  ["about.html", "About"],
  ["suggestions.html", "Suggestion Box"],
];
function renderChrome() {
  const here = location.pathname.split("/").pop() || "index.html";
  const header = document.createElement("header");
  header.className = "site-header";
  header.innerHTML = `<div class="header-inner">
    <a class="brand" href="index.html" aria-label="Dingleberry League home">
      <img class="brand-logo" src="assets/logo-nav.png" alt="" width="52" height="54">
      <span class="brand-text"><span class="brand-name">DINGLE<span>BERRY</span></span>
      <span class="brand-tag">DYNASTY · FULL PPR · IDP · CLINGING ON SINCE 2022</span></span>
    </a>
    <button class="nav-toggle" aria-label="Menu">☰ Menu</button>
    <nav class="nav">${NAV.map(([h, l]) => `<a href="${h}" class="${h === here ? "active" : ""}">${l}</a>`).join("")}</nav>
  </div>`;
  document.body.prepend(header);
  header.querySelector(".nav-toggle").onclick = () => header.querySelector(".nav").classList.toggle("open");

  const footer = document.createElement("footer");
  footer.innerHTML = `<div class="inner">
    <span>Dingleberry League · Commissioner: Lucas R (@rudedog12)</span>
    <span><a href="changelog.html">What's new</a> · Live data from the <a href="https://docs.sleeper.com/" target="_blank" rel="noopener">Sleeper API</a> · Updated <span id="updated">just now</span></span>
  </div>`;
  document.body.append(footer);
}
document.addEventListener("DOMContentLoaded", renderChrome);

/* Run a page's async main() and show any error in place */
function boot(main) {
  document.addEventListener("DOMContentLoaded", () => {
    main().catch((e) => {
      console.error(e);
      document.querySelectorAll(".loading").forEach((n) => (n.innerHTML = `<span class="error">Couldn't load data: ${esc(e.message)}</span>`));
    });
  });
}
