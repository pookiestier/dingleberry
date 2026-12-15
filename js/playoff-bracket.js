/* Playoff bracket engine: turns Sleeper's winners/losers brackets into labeled, seeded games.
   Used by the Schedule page, the home page's matchups and Team Info (through schedule-data.js).

   - Games come from Sleeper's bracket rows: { r: round, m: match id, p: placement, t1, t2, t1_from, t2_from, w, l }.
     Round r is played in Week playoff_week_start + r - 1. Points and live status come from /matchups/<week>
     (the matchup_id in those rows is the leftover regular-season pairing, so it is never used for playoff games).
   - Seeds follow the final regular-season standings (win %, then points for): the two bye teams are seeds 1-2 (in
     bracket order) and the round-1 teams are seeded by standings. Teams outside the playoffs get no seed; they show
     their final regular-season standing (7-10) in the same parentheses.
   - Labels: p = 1 "Championship", other p "3rd Place Game", "5th Place Game"...; otherwise by stage
     (round 1 "Wild Card", the round before the final "Semifinal"). The losers bracket is this league's Toilet Bowl:
     Sleeper advances the LOSER of each game (its "w" is the team that lost on the scoreboard), p = 1 is the Toilet Bowl
     final and p = 3 the 7th place game between the round-1 winners.
   - A slot whose teams aren't known yet reads "Winner of (4) vs (5)" (or "Loser of ..."); once the feeder game is
     final on the scoreboard the slot fills in without waiting for Sleeper to update its bracket. */

/* Label for one bracket game. bracket: "w" winners / "l" losers; R = last round of the winners bracket */
function pbLabel(m, bracket, R = 3, hasByes = true, nPo = 6) {
  if (bracket === "w") {
    if (m.p === 1) return "Championship";
    if (m.p) return ord(m.p) + " Place Game";
    const d = R - m.r;
    return d === 1 ? "Semifinal" : d === 2 ? (m.r === 1 && hasByes ? "Wild Card" : "Quarterfinal") : m.r === 1 ? "Wild Card" : "Round " + m.r;
  }
  if (m.p === 1) return "Toilet Bowl Final";
  if (m.p === 3) return "Toilet Bowl · " + ord(nPo + 1) + " Place Game";
  if (m.p) return "Toilet Bowl · Placement Game";
  return "Toilet Bowl · Round " + m.r;
}
const PB_ROUND_NAMES = ["Wild Card", "Semifinals", "Championship"];
const pbSeedTag = (n) => (n == null ? "" : '<span class="seed-no" title="' + (n <= 6 ? "Playoff seed " + n : "Final regular-season standing: " + ord(n)) + '">(' + n + ")</span>");

/* Pure builder (also used by the test harness).
   in: { W, nPo, wb, lb, order: roster ids in final regular-season standing order, rowsByWeek: { wk: [Sleeper matchup rows] },
         liveWeek, players, nflGames, statusFn }
   out: { seedOf: { rid: n }, playoffSeed: { rid: n } (top nPo only), byes: [rid], weeks: { wk: { games, byes } } } */
function pbBuild({ W, nPo = 6, wb = [], lb = [], order, rowsByWeek = {}, liveWeek = 99, players, nflGames, statusFn }) {
  const rank = Object.fromEntries(order.map((rid, i) => [rid, i + 1]));
  const R = Math.max(3, ...wb.map((m) => m.r));
  /* ---- seeds ---- */
  const byes = [];
  for (const m of wb.filter((x) => x.r === 2 && x.p == null).sort((a, b) => a.m - b.m)) {
    if (m.t1 != null && !m.t1_from) byes.push(m.t1);
    if (m.t2 != null && !m.t2_from) byes.push(m.t2);
  }
  const r1 = [...new Set(wb.filter((m) => m.r === 1 && m.p == null).flatMap((m) => [m.t1, m.t2]).filter((x) => x != null))].sort((a, b) => rank[a] - rank[b]);
  let seeded = [...byes, ...r1];
  if (seeded.length !== nPo || new Set(seeded).size !== nPo || seeded.some((x) => rank[x] == null)) seeded = order.slice(0, nPo);
  const seedOf = {};
  seeded.forEach((rid, i) => { seedOf[rid] = i + 1; });
  let n = seeded.length;
  for (const rid of order) if (seedOf[rid] == null) seedOf[rid] = ++n;
  const playoffSeed = Object.fromEntries(seeded.map((rid, i) => [rid, i + 1]));

  /* ---- games ---- */
  const all = [];
  for (const [bracket, B] of [["w", wb], ["l", lb]]) for (const m of B) {
    all.push({ bracket, m: m.m, r: m.r, p: m.p || null, wk: W + m.r - 1, a: m.t1 ?? null, b: m.t2 ?? null, fromA: m.t1_from || null, fromB: m.t2_from || null, sleeperW: m.w ?? null, tb: bracket === "l" });
  }
  const find = (bracket, id) => all.find((g) => g.bracket === bracket && g.m === id);
  const rowOf = (wk, rid) => (rowsByWeek[wk] || []).find((x) => x.roster_id === rid);
  const settle = (g) => {
    g.ap = g.bp = null; g.status = "upcoming"; g.winner = null; g.tie = false; g.left = undefined;
    if (g.a != null && g.b != null && seedOf[g.b] < seedOf[g.a]) { const t = g.a; g.a = g.b; g.b = t; } /* list the higher seed first */
    if (g.a == null || g.b == null) return;
    const ra = rowOf(g.wk, g.a), rb = rowOf(g.wk, g.b);
    g.ap = ra ? ra.points || 0 : null; g.bp = rb ? rb.points || 0 : null;
    if (!ra || !rb) return;
    if (g.wk < liveWeek) g.status = "final";
    else if (g.wk > liveWeek) g.status = "upcoming";
    else if (statusFn) { const s = statusFn(ra, rb, g.wk, liveWeek, players, nflGames); g.status = s.status; g.left = s.left; }
    if (g.status === "final") {
      if (g.ap > g.bp) g.winner = g.a; else if (g.bp > g.ap) g.winner = g.b;
      else if (!g.tb && (g.sleeperW === g.a || g.sleeperW === g.b)) g.winner = g.sleeperW; /* Sleeper breaks winners-bracket ties */
      else g.tie = true;
    }
  };
  /* Resolve slots round by round: Sleeper's value wins, otherwise the feeder game's final scoreboard result.
     In the Toilet Bowl Sleeper's "w" is the team that lost on the scoreboard (it advances), so w/l swap. */
  for (let r = 1; r <= R; r++) {
    for (const g of all.filter((x) => x.r === r)) {
      for (const [slot, from] of [["a", g.fromA], ["b", g.fromB]]) {
        if (g[slot] != null || !from) continue;
        const f = find(g.bracket, from.w ?? from.l);
        if (!f || f.status !== "final" || f.winner == null) continue;
        const wantWinner = (from.w != null) !== g.tb; /* winners bracket: w -> winner; Toilet Bowl: w -> loser */
        g[slot] = wantWinner ? f.winner : (f.winner === f.a ? f.b : f.a);
        g.localFill = true;
      }
      settle(g);
    }
  }
  /* ---- labels, slot text, seeds ---- */
  const seedFor = (rid) => (rid == null ? null : seedOf[rid]);
  const feederDesc = (g, from) => {
    const f = find(g.bracket, from.w ?? from.l);
    if (!f) return "Game " + (from.w ?? from.l);
    const s = (rid) => (rid == null ? "TBD" : "(" + seedOf[rid] + ")");
    return f.a == null && f.b == null ? "Game " + f.m : s(f.a) + " vs " + s(f.b);
  };
  const hasByes = byes.length > 0;
  for (const g of all) {
    g.label = pbLabel(g, g.bracket, R, hasByes, nPo);
    g.kind = g.tb ? "tb" : g.p && g.p !== 1 ? "po-place" : "po";
    g.seedA = seedFor(g.a); g.seedB = seedFor(g.b);
    for (const [slot, from] of [["A", g.fromA], ["B", g.fromB]]) {
      if (g["slot" + slot] || !from || g[slot.toLowerCase()] != null) continue;
      const wantWinner = (from.w != null) !== g.tb;
      g["slot" + slot] = (wantWinner ? "Winner" : "Loser") + " of " + feederDesc(g, from);
    }
    if (g.tb) g.note = g.p === 3 ? "Round 1 winners play for 7th" : g.p === 1 ? "Round 1 losers advance; the loser of this game finishes last" : "The loser advances";
  }
  const order2 = (a, b) => (a.tb - b.tb) || ((a.p === 1 ? 0 : 1) - (b.p === 1 ? 0 : 1)) || ((a.p || 0) - (b.p || 0)) || a.m - b.m;
  const weeks = {};
  for (let r = 1; r <= R; r++) {
    const wk = W + r - 1;
    weeks[wk] = { games: all.filter((g) => g.r === r).sort(order2), byes: r === 1 ? byes : [] };
  }
  return { seedOf, playoffSeed, byes, weeks, R };
}

/* Fetch the brackets and every playoff week played so far, then build. Returns null when Sleeper has no bracket yet.
   order: roster ids in final regular-season standing order (sortStandings). */
async function pbLoad(league, order, liveWeek, players, nflGames) {
  const W = league.settings.playoff_week_start || 15;
  if (liveWeek < W) return null;
  try {
    const last = Math.min(liveWeek, W + 2);
    const wks = Array.from({ length: last - W + 1 }, (_, i) => W + i);
    const [wb, lb, ...rows] = await Promise.all([
      sleeper("/league/" + LEAGUE_ID + "/winners_bracket", { ttlMinutes: 1 }),
      sleeper("/league/" + LEAGUE_ID + "/losers_bracket", { ttlMinutes: 1 }).catch(() => []),
      ...wks.map((w) => sleeper("/league/" + LEAGUE_ID + "/matchups/" + w, { ttlMinutes: w >= liveWeek - 1 ? 1 : 5 })),
    ]);
    if (!Array.isArray(wb) || !wb.length || !wb.some((m) => m.r === 1 && m.t1 != null)) return null;
    return pbBuild({ W, nPo: league.settings.playoff_teams || 6, wb, lb: Array.isArray(lb) ? lb : [], order, rowsByWeek: Object.fromEntries(wks.map((w, i) => [w, rows[i]])), liveWeek, players, nflGames, statusFn: matchupStatus });
  } catch (e) { console.error("playoff bracket unavailable", e); return null; }
}
