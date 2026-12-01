/* Read-only sync for separate published fixture and result spreadsheets. */
(() => {
  "use strict";

  const parseCSV = raw => {
    const rows = [];
    let row = [], cell = "", quoted = false;
    for (let i = 0; i < raw.length; i++) {
      const char = raw[i];
      if (quoted) {
        if (char === '"' && raw[i + 1] === '"') { cell += '"'; i++; }
        else if (char === '"') quoted = false;
        else cell += char;
      } else if (char === '"') quoted = true;
      else if (char === ",") { row.push(cell); cell = ""; }
      else if (char === "\n" || char === "\r") {
        if (char === "\r" && raw[i + 1] === "\n") i++;
        row.push(cell); rows.push(row); row = []; cell = "";
      } else cell += char;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(cells => cells.some(value => value.trim()));
  };

  const key = value => String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  const dateValue = value => {
    const input = String(value || "").trim();
    let match = input.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (match) return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
    match = input.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})/);
    if (match) return `${match[3]}-${match[2].padStart(2, "0")}-${match[1].padStart(2, "0")}`;
    const parsed = new Date(input);
    return Number.isNaN(parsed.getTime()) ? "" : `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, "0")}-${String(parsed.getDate()).padStart(2, "0")}`;
  };
  const number = value => {
    const match = String(value || "").trim().match(/\d+/);
    return match ? Number(match[0]) : null;
  };
  const first = (row, headers, aliases) => {
    for (const alias of aliases) {
      const index = headers.indexOf(alias);
      if (index >= 0 && String(row[index] || "").trim()) return String(row[index]).trim();
    }
    return "";
  };
  const parseSheet = raw => {
    const rows = parseCSV(raw);
    if (rows.length < 2) return [];
    const headers = rows.shift().map(key);
    return rows.map(row => {
      const get = (...names) => first(row, headers, names);
      const d = dateValue(get("date", "match_date", "fixture_date"));
      const home = get("home_team", "home", "hometeam");
      const away = get("away_team", "away", "awayteam");
      let opp = get("opponent", "opposition", "team");
      let ha = /^a/i.test(get("home_away", "venue_status", "ha")) ? "A" : "H";
      const clubName = String(D.club?.name || "Masters FC").toLowerCase();
      if (home && away) {
        const homeIsClub = home.toLowerCase().includes(clubName) || clubName.includes(home.toLowerCase());
        const awayIsClub = away.toLowerCase().includes(clubName) || clubName.includes(away.toLowerCase());
        if (homeIsClub) { opp = away; ha = "H"; }
        else if (awayIsClub) { opp = home; ha = "A"; }
        else if (!opp) { opp = away; ha = "H"; }
      }
      const scoreHome = get("masters_goals", "goals_for", "goals_scored", "gf", "home_goals");
      const scoreAway = get("opponent_goals", "goals_against", "ga", "away_goals");
      let gf = number(scoreHome), ga = number(scoreAway);
      const score = get("score", "result", "full_time_score");
      if ((gf === null || ga === null) && score) {
        const pair = score.match(/(\d+)\s*[-–:]\s*(\d+)/);
        if (pair) {
          const firstScore = Number(pair[1]), secondScore = Number(pair[2]);
          [gf, ga] = ha === "H" ? [firstScore, secondScore] : [secondScore, firstScore];
        }
      }
      if (!opp) {
        const match = get("match", "fixture").match(/^(.+?)\s+(?:vs?\.?|v)\s+(.+)$/i);
        if (match) {
          if (match[1].toLowerCase().includes(clubName)) { opp = match[2].trim(); ha = "H"; }
          else if (match[2].toLowerCase().includes(clubName)) { opp = match[1].trim(); ha = "A"; }
        }
      }
      return {
        d, opp, ha,
        v: get("venue", "stadium") || "TBC",
        c: get("competition", "league", "tournament") || "FDH Bank Premiership",
        t: get("time", "kick_off", "kickoff", "kick_off_time") || "TBC",
        gf, ga
      };
    }).filter(match => match.d && match.opp);
  };

  async function load(url) {
    if (!url) return [];
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return parseSheet(await response.text());
  }

  async function sync() {
    const updates = await Promise.allSettled([load(D.fixtureSheetUrl), load(D.resultSheetUrl)]);
    let changed = false;
    const [fixtures, results] = updates;
    if (fixtures.status === "fulfilled" && fixtures.value.length) {
      D.upcoming = fixtures.value.map(({d, opp, ha, v, t, c}) => ({d, opp, ha, v, t, c}));
      changed = true;
    } else if (fixtures.status === "rejected") console.warn("Fixture Sheet unavailable; using saved fixtures.", fixtures.reason);
    if (results.status === "fulfilled" && results.value.length) {
      const completed = results.value.filter(match => match.gf !== null && match.ga !== null)
        .map(({d, opp, ha, v, c, gf, ga}) => ({d, opp, ha, v, c, gf, ga}));
      if (completed.length) { D.results = completed; changed = true; }
    } else if (results.status === "rejected") console.warn("Results Sheet unavailable; using saved results.", results.reason);
    if (changed) window.dispatchEvent(new Event("hashchange"));
  }

  sync().catch(error => console.warn("Google Sheets sync failed; saved data remains visible.", error));
})();
