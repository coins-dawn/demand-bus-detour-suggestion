// 画面: 左端のペイン＝名前・条件（病院・家の近くのバス停・日付・診察が終わる見込み時刻）・帰りの経路の候補、その右＝地図
// かわまるの地区2 だけ。乗り物はかわまると歩きだけ（電車・タクシーは出さない）
const { District } = Engine;
const { GROUPS } = Plan;
const { Trip } = TripPlan;

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const fmt = (t) => `${Math.floor(t / 3600)}:${String(Math.floor(t / 60) % 60).padStart(2, "0")}`;
const mins = (sec) => Math.max(0, Math.round(sec / 60));
const dur = (sec) => { const m = mins(sec); return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? (m % 60) + "分" : ""}` : `${m}分`; };
const COLORS = { 1: "#1c7ed6", 2: "#0c8599", 3: "#7048e8" };
const ME = "#f76707";   // 経路の線（かわまるのオレンジ）
const GROUP_ICON = { rest: "coffee", errand: "cart", sit: "bench" };
const GROUP_COLOR = { rest: "#a0522d", errand: "#2b8a3e", sit: "#1971c2" };
const KIND_ICON = { cafe: "coffee", fast_food: "hamburger", restaurant: "silverware-fork-knife", supermarket: "cart",
  convenience: "store-24-hour", drug: "pill", post: "email", bank: "bank", books: "book-open-variant", bakery: "bread-slice",
  park: "tree", bench: "bench", community: "account-group", library: "library" };
// 混み具合の 4 段階（この地区のこの月の中での位置）
const LV = [
  { t: "空いている", c: "#fff4e6", ink: "#8a5a00" },
  { t: "ふつう", c: "#ffd8a8", ink: "#8a4b00" },
  { t: "混んでいる", c: "#ffa94d", ink: "#7a3300" },
  { t: "とても混んでいる", c: "#e8590c", ink: "#fff" },
];
const chip = (l) => `<span class="lv" style="background:${LV[l].c};color:${LV[l].ink}">${LV[l].t}</span>`;
const BIN = 1800, T0 = 8 * 3600, T1 = 18 * 3600, NB = (T1 - T0) / BIN;
const WD = "月火水木金土日";
const HOLIDAYS = new Set(["20260720"]);

const G = "2";   // かわまるの地区2 だけを扱う
const S = {
  data: null, med: null, walk: { p: {}, c: {} }, geom: {}, line: new Map(), eng: {}, base: {}, stats: {},
  g: G, stop: "", hosp: "", di: -1, E: null, genre: "", back: null, backSel: null, view: "form",
};
const day = () => S.data.days[S.di];
const jdate = (iso) => { const [y, m, d] = iso.split("-").map(Number); return `${y}年${m}月${d}日`; };
const medOf = (id) => S.med.list.find((x) => x.id === id);
let trip;

// ------------------------------------------------------------------ 道路の形
function decode(str) {
  let i = 0, lat = 0, lon = 0; const out = [];
  while (i < str.length) {
    for (const k of [0, 1]) {
      let b, shift = 0, res = 0;
      do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = (res & 1) ? ~(res >> 1) : (res >> 1);
      if (k === 0) lat += d; else lon += d;
    }
    out.push([lon / 1e5, lat / 1e5]);
  }
  return out;
}
function seg(g, a, b) {
  const key = g + a + ">" + b;
  if (S.line.has(key)) return S.line.get(key);
  const st = S.data.stops;
  let pts = null;
  const k = a < b ? `${a}|${b}` : `${b}|${a}`;
  const enc = S.geom[g] && S.geom[g][k];
  if (enc) { pts = decode(enc); if (a > b) pts.reverse(); }
  if (!pts || pts.length < 2) pts = [[st[a].lon, st[a].lat], [st[b].lon, st[b].lat]];
  pts[0] = [st[a].lon, st[a].lat]; pts[pts.length - 1] = [st[b].lon, st[b].lat];
  const o = { pts };
  S.line.set(key, o);
  return o;
}
// 予約 r が乗ってから降りるまでに車が通る道（相乗りの寄り道を含む）
function busPath(g, plan, r) {
  const D = S.eng[g], ids = plan.route.map((x) => D.ids[x.k === "P" ? x.r.pi : x.r.di]);
  const i0 = plan.route.findIndex((x) => x.r === r && x.k === "P"), i1 = plan.route.findIndex((x) => x.r === r && x.k === "D");
  let pts = [];
  for (let i = i0 + 1; i <= i1; i++) if (ids[i] !== ids[i - 1]) pts = pts.concat(seg(g, ids[i - 1], ids[i]).pts);
  return pts;
}
// 歩く道（OSRM の徒歩で取った形。なければまっすぐ）
const xy = (k) => { const p = trip.pos(k); return [p.lon, p.lat]; };
function walkPath(a, b) {
  const w = S.walk.p[a < b ? `${a}|${b}` : `${b}|${a}`];
  let pts = w ? decode(w[0]) : [];
  if (w && a > b) pts.reverse();
  if (!w) pts = doorPath(a, b, "w");
  return [xy(a)].concat(pts, [xy(b)]);
}
// バス停 ⇔ 病院 を乗り物なしで行く道（door_<g>.json はバス停 → 病院 の向き）
function doorPath(a, b, kind) {
  const d = trip.doorOf(a, b, kind);
  if (!d) return [];
  const pts = decode(d[0]);
  return a[0] === "h" ? pts.reverse() : pts;
}
// 地区ごとの door_<g>.json を読む（はじめて使うときだけ）
async function loadDoor(g) {
  if (trip.door[g]) return;
  const d = await fetch(`data/door_${g}.json`).then((r) => r.ok ? r.json() : null).catch(() => null);
  trip.setDoor(g, d || { c: {}, w: {} });
}
const pt = (c, p = {}) => ({ type: "Feature", geometry: { type: "Point", coordinates: c }, properties: p });
const fc = (f) => ({ type: "FeatureCollection", features: f });

// 寄り道のスポットの地区: 地区の範囲の中ならその地区、外ならいちばん近いバス停の地区
function inside([x, y], poly) {
  let c = false;
  for (let i = 0; i < poly.length - 1; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[i + 1];
    if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) c = !c;
  }
  return c;
}
function spotDistrict(s) {
  for (const [g, d] of Object.entries(S.data.districts)) if (inside([s.lon, s.lat], d.hull)) return g;
  let best = null, bd = Infinity;
  for (const [g, d] of Object.entries(S.data.districts)) for (const id of d.stops) {
    const p = S.data.stops[id], dd = (p.lon - s.lon) ** 2 + (p.lat - s.lat) ** 2;
    if (dd < bd) { bd = dd; best = g; }
  }
  return best;
}

// ------------------------------------------------------------------ 運行日（実績の予約を配車の計算で受け付け直す。3 地区とも）
function loadDay() {
  const d = day();
  S.eng = { [G]: new District(S.data, G) };
  S.base = { [G]: S.eng[G].replay(d.reqs[G]).plan };
  trip.setDay(d, S.eng, S.base);
}

// ------------------------------------------------------------------ 混み具合の集計（地区ごと、ひと月分）
const cg = () => G;
const cgName = () => S.data.districts[G].name;
function stats(g) {
  if (S.stats[g]) return S.stats[g];
  const bins = {}, tot = {};
  for (const d of S.data.days) {
    const b = Array(NB).fill(0); let n = 0;
    const rows = g === "all" ? Object.values(d.reqs).flat() : d.reqs[g];
    for (const r of rows) { const k = Math.floor((r[2] - T0) / BIN); if (k >= 0 && k < NB) b[k] += r[4]; n += r[4]; }
    bins[d.date] = b; tot[d.date] = n;
  }
  const qs = (arr) => { const s = arr.slice().sort((a, b) => a - b); return { Q: [0.33, 0.67, 0.9].map((p) => s[Math.floor(p * (s.length - 1))]), s }; };
  const win = [];
  for (const b of Object.values(bins)) for (let k = 1; k < NB; k++) win.push(b[k - 1] + b[k]);
  return S.stats[g] = { bins, tot, day: qs(Object.values(tot)), win: qs(win) };
}
const level = (v, Q) => v <= Q[0] ? 0 : v <= Q[1] ? 1 : v <= Q[2] ? 2 : 3;
function winCount(b, a) {
  let n = 0;
  for (let k = 0; k < NB; k++) { const t = T0 + k * BIN; if (t >= a && t < a + 3600) n += b[k]; }
  return n;
}
// 帰りは、診察が終わる時刻からの 1 時間

// ------------------------------------------------------------------ 吹き出し（日付のカレンダー・時刻の棒グラフ）
function openPop(kind) {
  const anchor = $(kind);
  $("pop").hidden = false;
  $("pop").dataset.kind = kind;
  if (kind === "date") renderCal(); else renderChart();
  const pane = $("pane"), r = anchor.getBoundingClientRect(), app = document.querySelector(".app").getBoundingClientRect();
  if (window.innerWidth > 900) {
    $("pop").style.left = (pane.offsetLeft + pane.offsetWidth + 10) + "px";
    $("pop").style.top = Math.max(12, Math.min(r.top - app.top - 40, app.height - $("pop").offsetHeight - 12)) + "px";
  } else { $("pop").style.left = ""; $("pop").style.top = ""; }
}
function closePop() { $("pop").hidden = true; }

function renderCal() {
  const st = stats(cg()), byDate = new Map(S.data.days.map((x, i) => [x.date, i]));
  const H = S.hosp && medOf(S.hosp);
  const ym = S.data.days[0].date.slice(0, 6), y = +ym.slice(0, 4), m = +ym.slice(4, 6);
  $("pop-title").textContent = `日付をえらぶ（${cgName()}の混み具合）`;
  const first = new Date(y, m - 1, 1), nd = new Date(y, m, 0).getDate(), lead = (first.getDay() + 6) % 7;
  let h = WD.split("").map((w, i) => `<span class="wd${i >= 5 ? " we" : ""}">${w}</span>`).join("");
  for (let i = 0; i < lead; i++) h += `<span></span>`;
  for (let dd = 1; dd <= nd; dd++) {
    const key = `${ym}${String(dd).padStart(2, "0")}`, idx = byDate.get(key);
    if (idx === undefined) { h += `<span class="day off" title="運行の記録なし">${dd}</span>`; continue; }
    const l = level(st.tot[key], st.day.Q);
    const hol = HOLIDAYS.has(key) ? " hol" : "";
    const shut = H && hospDay(H, S.data.days[idx]).closed;
    h += `<button type="button" class="day${idx === S.di ? " sel" : ""}${hol}${shut ? " shut" : ""}" data-i="${idx}" style="background:${LV[l].c};color:${LV[l].ink}" title="${m}/${dd} 予約 ${st.tot[key]} 人・${LV[l].t}${shut ? "・病院は休診" : ""}">${dd}${shut ? "<small>休診</small>" : ""}</button>`;
  }
  $("pop-body").innerHTML = `<div class="cal-title">${y}年${m}月</div><div class="cal">${h}</div>
    <div class="scale">${LV.map((x) => `<span><i style="background:${x.c}"></i>${x.t}</span>`).join("")}</div>
    <p class="note">色は、その日に${cgName()}のかわまるに乗った人の数（実績）。この月の中で多いか少ないかを 4 段階で出しています。${H ? `「休診」は、${esc(H.name)}が休みの日です（医療情報ネットより）。` : ""}</p>`;
  $("pop-body").querySelectorAll("button.day").forEach((b) => b.onclick = () => { setDate(+b.dataset.i); closePop(); });
}
function timeChoices() {
  const out = [];
  for (let t = 9 * 3600; t <= 17.5 * 3600; t += 1800) out.push(t);
  return out;
}
function renderChart() {
  $("pop-title").textContent = "診察が終わる見込み時刻をえらぶ";
  if (S.di < 0) { $("pop-body").innerHTML = `<p class="note big">先に日付をえらんでください。</p>`; return; }
  const st = stats(cg()), d = day(), b = st.bins[d.date];
  const brk = S.data.service.breaks.map(([x, y]) => [Engine.hm(x), Engine.hm(y)]);
  const max = Math.max(6, ...b);
  const E = S.E;
  const inBack = (t) => E != null && t >= E && t < E + 3600;
  let bars = "";
  for (let k = 0; k < NB; k++) {
    const t = T0 + k * BIN, isBrk = brk.some(([x, y]) => t >= x && t < y);
    const cls = isBrk ? "brk" : inBack(t) ? "hl" : "";
    bars += `<i class="${cls}" style="height:${(b[k] / max) * 100}%" title="${fmt(t)}〜 ${isBrk ? "休憩" : b[k] + "人"}"></i>`;
  }
  const pc = (t) => ((t - T0) / (T1 - T0)) * 100;
  const H = S.hosp && medOf(S.hosp), hd = H && hospDay(H, d);
  const btns = timeChoices().map((t) => {
    const l = level(winCount(b, t), st.win.Q);   // 診察が終わってからの 1 時間
    return `<button type="button" class="tbtn${t === E ? " sel" : ""}" data-t="${t}" style="--lv:${LV[l].c};--ink:${LV[l].ink}">${fmt(t)}</button>`;
  }).join("");
  const band = hd && !hd.closed ? hd.slots.map(([a, z]) => `<span class="rc" style="left:${pc(Math.max(a, T0))}%;width:${pc(Math.min(z, T1)) - pc(Math.max(a, T0))}%"></span>`).join("") : "";
  const hnote = !H ? "" : hd.closed ? `<p class="note-card bad"><span class="ic ic-information-outline"></span>${esc(H.name)}は、この日は休診日です（医療情報ネットより）。</p>`
    : `<div class="rcline"><i></i>${esc(H.name)}の${hd.lab}: ${slotText(hd)}（医療情報ネットより）</div>`;
  let verdict = "";
  if (E != null) {
    const n2 = winCount(b, E), l2 = level(n2, st.win.Q);
    verdict = `<div class="verdict"><div class="vrow"><span class="lab back">帰り</span>${fmt(E)} ごろから ${chip(l2)}<span class="vsub">${fmt(E)}〜${fmt(E + 3600)} に乗る人 ${n2} 人</span></div></div>`;
  }
  $("pop-body").innerHTML = `
    <div class="dayline">${+d.date.slice(4, 6)}月${+d.date.slice(6)}日（${d.wd}）・${cgName()}</div>
    ${verdict}
    ${hnote}
    <div class="chart"><div class="plot">${band ? `<div class="rcband">${band}</div>` : ""}<div class="bars">${bars}</div></div>
      <div class="axis">${[8, 10, 12, 14, 16, 18].map((h) => `<span style="left:${pc(h * 3600)}%">${h}時</span>`).join("")}</div></div>
    <div class="tbtns">${btns}</div>
    <p class="note">棒は、この日の 30 分ごとに乗った人の数（実績）。しま模様は運転手の休憩。ボタンの色は、その時刻から 1 時間の混み具合です。${E != null ? "オレンジの棒は、診察が終わってからの 1 時間です。" : ""}</p>`;
  $("pop-body").querySelectorAll(".tbtn").forEach((x) => x.onclick = () => { S.E = +x.dataset.t; renderChart(); syncForm(); setTimeout(closePop, 250); });
}

// ------------------------------------------------------------------ はじめに入れておく条件（地区2 の中で、帰りの寄り道がいちばんよく見える組を計算で選んだ）
// 高階郵便局 ← やしまクリニック、7/1（水）11:00 に終わる見込み。すぐの便は運転手の休憩で 23 分待ち、1 時間あとの便までにカフェ・すし屋・スーパー・本屋で過ごせる
const DEFAULT = { stop: "222", hosp: "1121121060500", date: "20260701", E: 11 * 3600 };
function setDefault() {
  S.stop = DEFAULT.stop; S.hosp = DEFAULT.hosp; S.E = DEFAULT.E;
  S.di = S.data.days.findIndex((d) => d.date === DEFAULT.date); loadDay();
}

// ------------------------------------------------------------------ 左のペイン
const stopName = (id) => (S.data.stops[id] || {}).name || id;
const stopsOf = (g) => S.data.districts[g].stops.slice().sort((a, b) => stopName(a).localeCompare(stopName(b), "ja"));
function syncForm() {
  $("from").innerHTML = `<option value="">バス停をえらぶ</option>` + stopsOf(G).map((s) => `<option value="${s}">${esc(stopName(s))}</option>`).join("");
  $("to").innerHTML = `<option value="">病院・診療所をえらぶ</option>` +
    S.med.list.filter((h) => h.g === G).map((h) => `<option value="${h.id}">${esc(h.name)}${h.kind === "病院" ? "（病院）" : ""}</option>`).join("");
  $("from").value = S.stop; $("to").value = S.hosp; $("genre").value = S.genre;
  for (const id of ["from", "to"]) $(id).classList.toggle("empty", !$(id).value);
  const d = S.di >= 0 ? day() : null;
  $("date").textContent = d ? `${+d.date.slice(4, 6)}月${+d.date.slice(6)}日（${d.wd}）` : "えらぶ";
  $("date").classList.toggle("empty", !d);
  $("time").textContent = S.E != null ? fmt(S.E) : "えらぶ";
  $("time").classList.toggle("empty", S.E == null);
  hospWarn();
  $("go").disabled = !ready();
  // 「検索」を押したときと条件が変わったら、結果を消して地図を 1 枚にもどす
  if (S.view === "back" && condKey() !== S.key) clearResults();
}
const condKey = () => ready() ? [S.hosp, S.stop, S.di, S.E, S.genre].join("|") : "";
const ready = () => !!(S.stop && S.hosp && S.di >= 0 && S.E != null);
function setDate(i) {
  S.di = i;
  loadDay(); syncForm();
}
function setStop(id) {
  S.stop = id;
  syncForm(); focusSel();
}
function setHosp(id) { S.hosp = id; syncForm(); focusSel(); }
// 検索の前は、地区の全体（区域とバス停）が収まるように引いておく。選んだ病院・バス停はピンで分かる
function focusSel() { fitArea(); }
function fitArea() {
  if (!shown(map)) return;
  const cs = S.data.districts[G].stops.map((s) => [S.data.stops[s].lon, S.data.stops[s].lat]);
  for (const f of S.area ? S.area.features : []) if (f.properties.g === G)
    for (const poly of f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates) cs.push(...poly[0]);
  map.fitBounds(bbox(cs), { padding: mapPad(40), maxZoom: 14, duration: 0 });
}

// ------------------------------------------------------------------ 帰りの経路の候補（左のペインの下）
function clearResults() {
  if ($("mapwrap").classList.contains("open")) closeMapView();
  S.back = S.backSel = null; S.key = "";
  setView("form");
  drawTrace();
  if (map) splitMap(false).then(fitArea);
}
function placeName(k) {
  if (!k) return "";
  if (k[0] === "h") return medOf(k.slice(1)).name;
  if (k[0] === "s") { const s = S.data.spots[+k.slice(1)]; return s.name || s.label; }
  return stopName(k);
}
// [a, b) に運転手の休憩がかかるなら、その説明
function breakIn(a, b) {
  const br = S.data.service.breaks.find(([x, y]) => Engine.hm(x) < b && Engine.hm(y) > a);
  return br ? `${br[0]}〜${br[1]} は運転手の休憩で、かわまるが動きません。` : "";
}
const endT = () => S.E;

// 帰り: 実績の予約を受け付け直した車の予定に差し込む。診察がのびても間に合う遅い便も出す
async function search() {
  closePop();
  if (!ready()) return;
  const key = S.key = condKey();
  $("go").classList.add("busy");
  await loadDoor(G);   // バス停と病院のあいだの歩く道
  if (key !== condKey()) { $("go").classList.remove("busy"); return; }   // 読んでいるあいだに条件が変わった
  const H = medOf(S.hosp), E = endT();
  const r = S.back = trip.back(S.hosp, S.stop, E, { buffer: true, group: S.genre || null });
  // 出すのは、「寄り道なし」（すぐ帰る・歩く）を 1 本と、寄り道の候補（タブ）。タクシーと「病院で待って遅い便」は出さない
  r.opts = r.opts.filter((o) => o.kind !== "taxi" && o.kind !== "wait");
  const plain = r.opts.find((o) => o.kind !== "spot");
  // 寄り道の 1 番手: 診察が 15 分以上のびても間に合うもの（なければ最初の候補）。タブの左端に置き、地図にもこれを出す（札はつけない）
  const spots = r.opts.filter((o) => o.kind === "spot");
  const rec = spots.find((o) => (o.slack || 0) >= 15 * 60) || spots[0];
  r.opts = (plain ? [plain] : []).concat(rec ? [rec] : [], spots.filter((o) => o !== rec));   // 0 番が寄り道なし、その次がおすすめ
  setView("back");
  const notes = [];
  const hn = hospNote(H);
  if (hn) notes.push(`<p class="note-card bad"><span class="ic ic-information-outline"></span>${hn}</p>`);
  else if (hospOther(H)) notes.push(`<p class="note-card warn"><span class="ic ic-information-outline"></span>${hospOther(H)}</p>`);
  if (r.none) notes.push(`<p class="note-card bad">${noneText(r, H)}</p>`);
  $("back-notes").innerHTML = notes.join("");
  if (!r.none && !r.opts.some((o) => o.kind === "spot"))
    notes.push(`<p class="note-card"><span class="ic ic-information-outline"></span>${S.genre ? `${GROUPS[S.genre].label}で、` : ""}帰りの便を待つあいだに寄れる場所は見つかりませんでした。</p>`);
  $("back-notes").innerHTML = notes.join("");
  // 寄り道なし（1 本）。押すと地図にこの経路を出す
  $("plain-sec").hidden = !plain;
  $("plain-body").innerHTML = plain ? panel(plain) : "";
  $("plain-body").onclick = (e) => { if (!e.target.closest(".map-open")) selectBack(0); };
  if (plain) $("plain-body").querySelector(".map-open").onclick = () => { selectBack(0); openMapView(); };
  // 寄り道あり（タブ）
  $("spot-sec").hidden = !r.opts.some((o) => o.kind === "spot");
  $("back-tabs").innerHTML = r.opts.map((o, i) => o.kind === "spot" ? tabHtml(o, i) : "").join("");
  $("back-tabs").querySelectorAll(".tab").forEach((b) => b.onclick = () => selectBack(+b.dataset.i));
  S.spotI = -1;
  $("back-body").onclick = (e) => { if (S.spotI >= 0 && !e.target.closest(".map-open")) selectBack(S.spotI); };
  // はじめに選ぶのは、寄り道の 1 番手（なければ寄り道なし）
  await splitMap(true);
  selectBack(rec ? r.opts.indexOf(rec) : 0);
  fitCoords(S.coords);
  $("go").classList.remove("busy");
  $("res").scrollIntoView({ behavior: "smooth", block: "start" });
}
// 候補をタブで切り替える（ナビタイムの検索結果のように）。タブには立ち寄る場所の種類と、そこで過ごす長さ
const SHORT = { "ドラッグストア・薬局": "薬局", "公民館・市民センター": "公民館", "ファストフード": "ファスト<wbr>フード" };
function tabHtml(o, i) {
  const sp = o.spot.s;
  return `<button type="button" class="tab g-${o.group}" data-i="${i}" role="tab"><span class="ic ic-${KIND_ICON[sp.kind]}"></span><span class="t1">${SHORT[sp.label] || esc(sp.label)}</span><span class="t2">${dur(o.stay)}</span></button>`;
}
// 経路を選ぶ（地図に出す）。寄り道なし＝0 番、寄り道ありのタブ＝1 番から
function selectBack(i) {
  const o = S.backSel = S.back.opts[i], spot = o.kind === "spot";
  if (spot && S.spotI !== i) {   // タブを切り替えたときだけ中身を描き直す
    S.spotI = i;
    $("back-tabs").querySelectorAll(".tab").forEach((b) => { const on = +b.dataset.i === i; b.classList.toggle("on", on); b.setAttribute("aria-selected", on); });
    const sel = $("back-tabs").querySelector(".tab.on");
    if (sel) sel.scrollIntoView({ block: "nearest", inline: "nearest" });
    $("back-body").innerHTML = panel(o);
    $("back-body").querySelector(".map-open").onclick = (e) => { e.stopPropagation(); selectBack(S.spotI); openMapView(); };
  }
  // 地図に出している方に色をつける
  $("plain-body").classList.toggle("sel", !spot);
  $("back-body").classList.toggle("sel", spot);
  drawTrace();
  fitCoords(S.coords);
  fitNear();
}
function noneText(r, H) {
  if (r.reason === "noStop") return `${esc(H.name)}のまわり 800m に、かわまるのバス停がありません。`;
  return `${fmt(r.T)} から 1 時間のあいだに乗れる便は、ほかの予約で埋まっています。時刻か日付を変えてください。`;
}
// 医療情報ネットの休診日・外来受付時間とくらべる
// 医療情報ネットの曜日ごとの時間で、その日のようすを見る
//   closed: 休診日 ／ slots: 外来受付（なければ診療時間）の [始め, 終わり] ／ lab: どちらの時間か
function hospDay(H, d) {
  const dt = +d.date.slice(6), w = WD.indexOf(d.wd), nth = Math.ceil(dt / 7), hol = HOLIDAYS.has(d.date);
  const key = hol ? "祝" : d.wd;
  const slots = (H.rc[key] || H.sh[key] || []).map(([a, b]) => [Engine.hm(a), Engine.hm(b), a, b]);
  const closed = hol ? H.hol === "0" || !slots.length : (H.ow[w] === "0" || H.wk[(nth - 1) * 7 + w] === "0" || !slots.length);
  return { closed, slots, lab: H.rc[key] ? "外来受付" : "診療時間", md: `${+d.date.slice(4, 6)}月${dt}日（${d.wd}${hol ? "・祝" : ""}）` };
}
const slotText = (x) => x.slots.map(([, , a, b]) => `${a.replace(/^0/, "")}〜${b.replace(/^0/, "")}`).join("、");
// 休診日なら、その知らせ（なければ ""）
function hospNote(H, d = day()) {
  const x = hospDay(H, d);
  return x.closed ? `${esc(H.name)}は、${x.md}は休診日です（医療情報ネットより）。日付を変えてください。` : "";
}
// 休み以外の注意（「その他の休診日」に書かれていること）
function hospOther(H) { return H.other ? `ほかの休み: ${esc(H.other)}（医療情報ネットより）。` : ""; }
function hospWarn() {
  const el = $("hosp-warn");
  const H = S.hosp && medOf(S.hosp), d = S.di >= 0 ? day() : null;
  const t = H && d ? hospNote(H, d) : "";
  el.hidden = !t;
  el.innerHTML = t ? `<span class="ic ic-information-outline"></span><span>${t}</span>` : "";
}

function panel(o) {
  let tag = "", ttl = "", note = "";
  const risk = o.slack != null ? (o.slack < 15 * 60 ? ` <span class="tag risk">診察がのびると乗り遅れる</span>` : ` <span class="tag safe">診察が ${dur(o.slack)} のびても間に合う</span>`) : "";
  switch (o.kind) {
    case "direct": {
      const g = mins(o.gap);
      tag = risk.trim();
      ttl = g <= 10 ? `終わってすぐ帰る` : `終わってすぐの便。乗り場で ${dur(o.gap)} 待つ`;
      if (g > 10) note = `<p class="note">${breakIn(endT(), endT() + o.gap) || "すぐあとの便は、ほかの予約で埋まっています。"}</p>`;
      break;
    }
    case "wait":
      tag = risk.trim();
      ttl = `余裕をもって遅い便に乗る。病院で ${dur(o.gap)} 待つ`;
      break;
    case "spot": {
      tag = risk.trim();
      ttl = `病院のまわりの${esc(o.spot.s.label)}で ${dur(o.stay)} 過ごす`;
      break;
    }
    case "walkonly":
      tag = `<span class="tag safe"><span class="ic ic-walk"></span>歩いて行ける</span>`;
      ttl = `歩いて約 ${mins(o.sec)} 分（約 ${Math.round(o.m / 10) * 10}m）`;
      break;
    case "walkfar":
      tag = `<span class="tag risk"><span class="ic ic-walk"></span>歩く</span>`;
      ttl = `歩いて約 ${mins(o.sec)} 分（約 ${(o.m / 1000).toFixed(1)}km）`;
      note = `<p class="note">少し遠いので、無理のないように。</p>`;
      break;
  }
  const items = routeItems([[o, ME]]);
  const t0 = o.steps[0].t, t1 = o.steps[o.steps.length - 1].t;
  return `<div class="tp-head">
      <div class="tp-row"><div class="tp-time">${fmt(t0)} <span class="ar">→</span> ${fmt(t1)} <span class="tp-dur">(${dur(t1 - t0)})</span></div>
        <span class="map-on" title="地図に表示中"><span class="ic ic-map-search-outline"></span>表示中</span>
        <button type="button" class="map-open" aria-label="経路を地図で確認"><span class="ic ic-map-search-outline"></span>地図</button></div>
      <div class="tp-ttl">${ttl}</div>
      <div class="tp-tags">${tag}</div>
      ${note}</div>
    ${rtHtml(items)}`;
}

// 経路（病院 → 家）を、乗換案内の結果のような縦の時系列で出す
function routeItems(legs) {
  const items = [];
  const node = (key, x) => {
    const last = items[items.length - 1];
    if (last && last.kind === "node" && last.key === key) {
      if (x.dep != null) last.dep = x.dep;
      if (last.arr == null && x.arr != null) last.arr = x.arr;
      last.subs.push(...(x.subs || []));
      last.tags = [...new Set([...last.tags, ...(x.tags || [])])];
      return last;
    }
    const n = Object.assign({ kind: "node", key, subs: [], tags: [], arr: null, dep: null }, x);
    items.push(n); return n;
  };
  for (const [o, color] of legs) {
    let board = null;
    for (const s of o.steps) {
      switch (s.type) {
        case "start": node(s.place, { name: placeName(s.place), dep: s.t, type: s.place[0] === "h" ? "hosp" : "stop" }); break;
        case "goal": node(s.place, { name: placeName(s.place), arr: s.t, type: s.place[0] === "h" ? "hosp" : "stop" }); break;
        case "board": node(s.stop, { name: stopName(s.stop), dep: s.t, tags: ["乗車"], type: "stop" }); board = s; break;
        case "alight":
          items.push({ kind: "seg", mode: "bus", color, t0: board.t, t1: s.t, g: board.g, share: board.share });
          node(s.stop, { name: stopName(s.stop), arr: s.t, tags: [s.home ? "降車（家の近く）" : "降車"], type: s.home ? "home" : "stop" }); break;
        case "waitstop": if (s.sec > 5 * 60) node(s.stop, { name: stopName(s.stop), arr: s.t, type: "stop", subs: [`${s.where || "乗り場"}で ${dur(s.sec)} 待つ`] }); break;
        case "waithosp": if (s.sec > 5 * 60) node("h" + s.h, { name: medOf(s.h).name, dep: s.t + s.sec, type: "hosp", subs: [`病院で ${dur(s.sec)} 待つ`] }); break;
        case "walk": if (s.sec > 0) items.push({ kind: "seg", mode: "walk", color, sec: s.sec }); break;
        case "stay": {
          const sp = s.spot;
          node(s.key, { name: sp.name || sp.label, arr: s.t, dep: s.t + s.sec, type: "spot", group: sp.group, tags: ["寄り道"],
            subs: [`<span class="c-${sp.group}"><span class="ic ic-${GROUP_ICON[sp.group]}"></span>${esc(sp.label)}で ${dur(s.sec)} 過ごす</span>`] });
          break;
        }
        case "hospout": node("h" + s.h, { name: medOf(s.h).name, dep: s.t, type: "hosp", tags: ["病院"] }); break;
      }
    }
  }
  return items;
}
// 乗換案内ふうの縦の時系列（候補を開いたところ）
function rtRow(x, i, items) {
  if (x.kind === "seg") {
    if (x.mode === "bus") return `<div class="rt-seg bus"><div class="rt-t"></div><div class="rt-rail"><i style="background:${x.color}"></i></div>
      <div class="rt-body"><div class="rt-mode" style="color:${x.color}"><span class="ic ic-van"></span>デマンドバス かわまる ${esc(S.data.districts[x.g].name)}</div>
      <div class="rt-mt">${fmt(x.t0)} 発 → ${fmt(x.t1)} 着（${mins(x.t1 - x.t0)}分）</div>${x.share ? `<div class="rt-mt share"><span class="ic ic-account-group"></span>乗り合い: ほかに ${x.share.pax} 人が乗ります</div>` : ""}</div></div>`;
    return `<div class="rt-seg walk"><div class="rt-t"></div><div class="rt-rail"><i style="border-color:${x.color}"></i></div>
      <div class="rt-body"><div class="rt-mode walk"><span class="ic ic-walk"></span>${x.label ? esc(x.label) + " 約" : "徒歩"} ${mins(x.sec)}分</div></div></div>`;
  }
  const end = i === 0 || i === items.length - 1;
  const ic = x.type === "hosp" ? "hospital-building" : x.type === "spot" ? GROUP_ICON[x.group] : end || x.type === "home" ? "home-variant" : "bus-stop";
  const times = [x.arr != null ? `<b>${fmt(x.arr)}</b>` : "", x.dep != null && x.dep !== x.arr ? `<span>${fmt(x.dep)}</span>` : ""].filter(Boolean);
  return `<div class="rt-node ${x.type}${end ? " end" : ""}"><div class="rt-t">${x.arr == null && x.dep != null ? `<b>${fmt(x.dep)}</b>` : times.join("")}</div>
    <div class="rt-rail"><span class="dot ${x.type}"><span class="ic ic-${ic}"></span></span></div>
    <div class="rt-body"><div class="rt-name">${esc(x.name)}${x.tags.map((t) => `<span class="rt-tag">${t}</span>`).join("")}</div>
    ${x.subs.map((t) => `<div class="rt-sub">${t}</div>`).join("")}</div></div>`;
  }
const rtHtml = (items) => `<div class="rt">${items.map((x, i) => rtRow(x, i, items)).join("")}</div>`;

// 結果の切り替え: form（条件がそろう前）／back（候補）
function setView(v) {
  S.view = v;
  $("res").hidden = v !== "back";
  $("v-empty").hidden = v === "back";
}

// ------------------------------------------------------------------ 地図の部品
async function svgImg(name, color, px) {
  const svg = (await (await fetch(`icons/${name}.svg`)).text()).replace(/currentColor/g, color).replace(/width="1em" height="1em"/, `width="${px}" height="${px}"`);
  const img = new Image(); img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg); await img.decode();
  return img;
}
async function icon(name, fg, bg, size = 44, ring = "#fff") {
  const img = await svgImg(name, fg, size * 0.58);
  const c = document.createElement("canvas"); c.width = c.height = size;
  const x = c.getContext("2d");
  x.beginPath(); x.arc(size / 2, size / 2, size / 2 - 3, 0, Math.PI * 2);
  x.fillStyle = bg; x.fill();
  x.lineWidth = 3; x.strokeStyle = ring; x.stroke();
  x.drawImage(img, size * 0.21, size * 0.21, size * 0.58, size * 0.58);
  return x.getImageData(0, 0, size, size);
}
// バス停（角丸の四角）
async function stopIcon(bg) {
  const size = 30, img = await svgImg("bus-stop", "#fff", 20);
  const c = document.createElement("canvas"); c.width = c.height = size;
  const x = c.getContext("2d");
  x.beginPath(); x.roundRect(3, 3, size - 6, size - 6, 6); x.fillStyle = bg; x.fill(); x.lineWidth = 2.5; x.strokeStyle = "#fff"; x.stroke();
  x.drawImage(img, 5, 5, 20, 20);
  return x.getImageData(0, 0, size, size);
}
// ピン（丸＋とがり）
async function pin(name, bg) {
  const w = 44, h = 56;
  const img = await svgImg(name, "#fff", 24);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const x = c.getContext("2d");
  x.beginPath(); x.moveTo(w / 2, h - 2); x.lineTo(w / 2 - 11, 34); x.lineTo(w / 2 + 11, 34); x.closePath();
  x.arc(w / 2, 21, 19, 0, Math.PI * 2);
  x.fillStyle = bg; x.fill(); x.lineWidth = 2.5; x.strokeStyle = "#fff"; x.stroke();
  x.beginPath(); x.arc(w / 2, 21, 16.5, 0, Math.PI * 2); x.fillStyle = bg; x.fill();
  x.drawImage(img, w / 2 - 12, 9, 24, 24);
  return x.getImageData(0, 0, w, h);
}
// 背景地図: OpenFreeMap の positron から、水・公園・道路・鉄道と市町の名前だけを残す
const KEEP = new Set(["background", "park", "water", "waterway",
  "highway_minor", "highway_major_casing", "highway_major_inner", "highway_major_subtle",
  "highway_motorway_casing", "highway_motorway_inner", "highway_motorway_subtle", "railway",
  "label_city", "label_town"]);
// 右の地図（寄り道のまわりの拡大）には、建物・小道・道の名前も出す
const KEEP_NEAR = new Set(["building", "highway_path", "railway_dashline", "highway-name-minor", "highway-name-major"]);
async function baseStyle(near) {
  const st = await (await fetch("https://tiles.openfreemap.org/styles/positron")).json();
  st.layers = st.layers.filter((l) => KEEP.has(l.id) || (near && KEEP_NEAR.has(l.id))).map((l) => {
    if (l.type === "symbol") {
      l.layout = Object.assign({}, l.layout, { "text-field": ["coalesce", ["get", "name:ja"], ["get", "name"]] });
      l.paint = Object.assign({}, l.paint, { "text-color": "#8a939b", "text-halo-color": "#fff", "text-halo-width": 1.5 });
    }
    if (l.id === "railway") l.paint = Object.assign({}, l.paint, { "line-color": "#c3c8cd", "line-width": 1.2 });
    return l;
  });
  return st;
}

// ------------------------------------------------------------------ 地図
let map, map2, popup;   // map: 経路の全体（検索の前は 1 枚だけ）／map2: 寄り道のまわりの拡大（検索したら右に出す）
function drawTrace() {
  if (!map || !map.getSource("route")) return;
  const near = [];   // 右の地図に収める点: 病院から乗り場までの歩き・寄り道の場所
  const F = [], marks = [];
  const shown = [];
  if (S.view === "back" && S.backSel) shown.push([S.backSel, "back"]);
  for (const [o, leg] of shown) {
    const line = (c, kind, extra = {}) => c.length > 1 && F.push({ type: "Feature", geometry: { type: "LineString", coordinates: c }, properties: Object.assign({ kind, leg }, extra) });
    for (const b of o.legs) line(busPath(b.g, b.plan, b.r), "bus");
    for (const s of o.steps) {
      if (s.type === "walk" && s.sec > 0) { const c = walkPath(s.from, s.to); line(c, "walk"); if (o.kind !== "walkonly" && o.kind !== "walkfar") near.push(...c); }
      if (s.type === "stay") near.push([s.spot.lon, s.spot.lat]);
      if (s.type === "stay") marks.push(pt([s.spot.lon, s.spot.lat], { icon: "pin-" + s.spot.group, label: s.spot.name || s.spot.label }));
    }
  }
  if (S.stop) marks.push(pt(xy(S.stop), { icon: "pin-home", label: stopName(S.stop) }));
  if (S.hosp) marks.push(pt(xy("h" + S.hosp), { icon: "pin-hosp", label: medOf(S.hosp).name }));
  S.coords = F.flatMap((f) => f.geometry.coordinates).concat(marks.map((m) => m.geometry.coordinates));
  if (S.hosp) near.push(xy("h" + S.hosp));
  S.near = near;
  for (const m of [map, map2]) if (m && m.getSource("route")) { m.getSource("route").setData(fc(F)); m.getSource("marks").setData(fc(marks)); }
  legend(shown);
}
function mapPad(p) {
  if (window.innerWidth <= 900) return 40;
  // 地図はペインの右。左上の「表示」の箱と、左下の凡例にかからないように空ける。右は拡大縮小のボタンのぶん
  const ly = $("layers"), lg = $("legend"), h = $("map").offsetHeight;
  const top = Math.max(p, ly.offsetTop + ly.offsetHeight + 24);
  const bottom = Math.max(p + 40, h - lg.offsetTop + 24);
  return { top, bottom, left: p, right: p + 50 };
}
const bbox = (cs) => { const xs = cs.map((c) => c[0]), ys = cs.map((c) => c[1]); return [[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]]; };
const shown = (m) => m && m.getContainer().offsetWidth > 0;   // スマホでは、地図を開くまで隠れている
function fitCoords(cs, maxZoom = 15.5) {
  if (!shown(map) || !cs || !cs.length) return;
  map.fitBounds(bbox(cs), { padding: mapPad(60), maxZoom, duration: 700 });
}
// 右の地図: 寄り道の場所と、病院・乗り場までの歩く道が大きく見えるように
function fitNear() {
  if (!shown(map2) || !S.near || !S.near.length) return;
  const small = window.innerWidth <= 900;
  map2.fitBounds(bbox(S.near), { padding: small ? { top: 56, bottom: 96, left: 30, right: 60 } : { top: 70, bottom: 100, left: 60, right: 70 }, maxZoom: 17.5, duration: 700 });
}
// スマホ: 地図は最初は出さない。結果の「地図」ボタンで、画面の手前に全面で開く（上＝経路の全体、下＝寄り道のまわり）
const small = () => matchMedia("(max-width: 900px)").matches;
function openMapView() {
  if ($("mapwrap").classList.contains("open")) return;
  $("mapwrap").classList.add("open");
  document.body.classList.add("map-open-body");
  history.pushState({ mapView: 1 }, "");   // 戻るボタンで閉じられるように
  for (const m of [map, map2]) if (m) m.resize();
  fitCoords(S.coords); fitNear();
}
function hideMapView() {
  $("mapwrap").classList.remove("open");
  document.body.classList.remove("map-open-body");
  if (popup) popup.remove();
}
function closeMapView() { if (history.state && history.state.mapView) history.back(); else hideMapView(); }
// 地図を左右に分ける（検索したとき）／1 枚にもどす（条件を変えたとき）
async function splitMap(on) {
  $("mapwrap").classList.toggle("split", on);
  map.resize();
  if (on && !map2) { map2 = await buildMap("map2", { near: true }); window.map2 = map2; }
  if (map2) map2.resize();
}
const SW = {
  bus: (c) => `<span class="sw bus" style="--c:${c}"></span>`,
  walk: (c) => `<span class="sw walk" style="--c:${c}"></span>`,
};
function legend(shown) {
  const rows = [];
  if (shown.length) {
    const has = (t) => shown.some(([o]) => o.steps.some((s) => s.type === t));
    if (has("board")) rows.push(`<div>${SW.bus(ME)}かわまる</div>`);
    if (has("walk")) rows.push(`<div>${SW.walk(ME)}歩く</div>`);
    rows.push(`<div class="sub">線は進む向きに流れます</div>`);
  } else {
    rows.push(`<div><span class="lg-stop" style="background:${COLORS[G]}"></span>かわまるのバス停（${esc(S.data.districts[G].name)}）</div>`);
    rows.push(`<div><span class="lg-dot" style="background:#e03131"></span>病院・診療所</div>`);
    rows.push(`<div class="sub">押すと、くわしい情報と登録のボタンが出ます</div>`);
  }
  $("legend").innerHTML = rows.join("");
}
function closedText(H) {
  const out = [];
  const offW = WD.split("").filter((w, i) => H.ow[i] === "0");
  if (offW.length) out.push(`${offW.join("・")}曜`);
  for (let n = 0; n < 5; n++) for (let i = 0; i < 7; i++) if (H.ow[i] === "1" && H.wk[n * 7 + i] === "0") out.push(`第${n + 1}${WD[i]}曜`);
  if (H.hol === "0") out.push("祝日");
  return out.join("、");
}
function hospPopup(H) {
  const rc = Object.keys(H.rc).length ? H.rc : H.sh, lab = Object.keys(H.rc).length ? "外来受付" : "診療時間";
  // 同じ時間の曜日はまとめる（月火水金 9:00〜12:00、14:30〜18:00）
  const groups = [];
  for (const w of (WD + "祝").split("")) {
    if (!rc[w]) continue;
    const txt = rc[w].map(([a, b]) => `${a.replace(/^0/, "")}〜${b.replace(/^0/, "")}`).join("、");
    const g = groups.find((x) => x.txt === txt);
    if (g) g.days += w; else groups.push({ days: w, txt });
  }
  const rows = groups.map((g) => `<tr><th>${g.days}</th><td>${g.txt}</td></tr>`).join("");
  const closed = closedText(H);
  const deps = H.deps.slice(0, 8).join("、") + (H.deps.length > 8 ? ` ほか ${H.deps.length - 8}` : "");
  return `<div class="pp">
    <div class="pp-kind" style="color:#c92a2a">${H.kind}・${esc(S.data.districts[H.g].name)}</div>
    <div class="pp-name">${esc(H.name)}</div>
    <div class="pp-addr">${esc(H.addr)}</div>
    ${rows ? `<div class="pp-h">${lab}</div><table class="pp-t">${rows}</table>` : ""}
    ${closed ? `<div class="pp-row"><b>休診</b> ${esc(closed)}</div>` : ""}
    ${H.other ? `<div class="pp-row"><b>ほかの休み</b> ${esc(H.other)}</div>` : ""}
    ${deps ? `<div class="pp-row"><b>診療科</b> ${esc(deps)}</div>` : ""}
    ${H.hp ? `<div class="pp-row"><a href="${esc(H.hp)}" target="_blank" rel="noopener">ホームページ</a></div>` : ""}
    <div class="pp-src">出典: 医療情報ネット（${jdate(S.med.asof)}時点）</div>
    <button type="button" class="pp-btn go" data-h="${H.id}">病院に登録する</button></div>`;
}
function stopPopup(id) {
  const g = trip.stopG(id);
  return `<div class="pp">
    <div class="pp-kind" style="color:${COLORS[g]}">かわまるのバス停・${esc(S.data.districts[g].name)}</div>
    <div class="pp-name">${esc(stopName(id))}</div>
    <button type="button" class="pp-btn go" data-s="${id}">家の近くのバス停に登録する</button></div>`;
}
function openPopup(m, lngLat, html) {
  if (popup) popup.remove();
  popup = new maplibregl.Popup({ maxWidth: "300px", offset: 14 }).setLngLat(lngLat).setHTML(html).addTo(m);
  const el = popup.getElement();
  el.querySelectorAll(".pp-btn").forEach((b) => b.onclick = () => {
    if (b.dataset.h) setHosp(b.dataset.h); else setStop(b.dataset.s);
    popup.remove();
  });
}

// 線を流す: 破線の模様を少しずつ進む向きへずらした列を用意しておき、順に差し替える
//   L: 線の長さ、G: すきま（どちらも線の太さを 1 とした長さ）、n: 一巡りのこま数
function dashSeq(L, G, n) {
  const P = L + G, out = [];
  for (let i = 0; i < n; i++) {
    const s = P * i / n;
    out.push(s + L <= P ? [0, s, L, P - s - L] : [s + L - P, P - L, P - s, 0]);
  }
  return out;
}
const DASH = { bus: dashSeq(2, 4.5, 16), walk: dashSeq(1.4, 1.2, 10) };
const OFF = { bus: -5, walk: -4 };   // 進む向きの左へ（px）
const FLOW_MS = { bus: 60, walk: 80 };   // 1 こまの長さ
function flow(t) {
  const fb = Math.floor(t / FLOW_MS.bus) % DASH.bus.length, fw = Math.floor(t / FLOW_MS.walk) % DASH.walk.length;
  if (fb !== flow.b || fw !== flow.w) {
    flow.b = fb; flow.w = fw;
    for (const m of [map, map2]) if (m && m.getLayer("route-bus-flow") && S.backSel) {
      m.setPaintProperty("route-bus-flow", "line-dasharray", DASH.bus[fb]);
      m.setPaintProperty("route-walk", "line-dasharray", DASH.walk[fw]);
    }
  }
  requestAnimationFrame(flow);
}

// 地図をつくる。左（経路の全体）と右（寄り道のまわりの拡大）の 2 枚で同じ部品を使う
async function buildMap(container, opt = {}) {
  const d = S.data;
  const m = new maplibregl.Map({ container, style: await baseStyle(!!opt.near), center: [139.47, 35.9], zoom: 12, attributionControl: false });
  m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
  m.addControl(new maplibregl.AttributionControl({ compact: !!opt.compact, customAttribution:
    `データ: <a href="https://ckan.odpt.org/" target="_blank" rel="noopener">公共交通オープンデータセンター</a>・医療情報ネット ほか／<a href="about.html">出典の詳細</a>` }), "bottom-right");
  await new Promise((r) => m.on("load", r));
  m.addImage("pin-home", await pin("home-variant", "#343a40"));
  m.addImage("pin-hosp", await pin("hospital-building", "#c92a2a"));
  for (const g of Object.keys(GROUP_ICON)) m.addImage("pin-" + g, await pin(GROUP_ICON[g], GROUP_COLOR[g]));
  m.addImage("hosp", await icon("hospital-building", "#fff", "#e03131", 32));
  for (const g of Object.keys(d.districts)) m.addImage("stop-" + g, await stopIcon(COLORS[g]));
  for (const s of d.spots) if (!m.hasImage("k-" + s.kind)) m.addImage("k-" + s.kind, await icon(KIND_ICON[s.kind] || "map-marker", "#fff", GROUP_COLOR[s.group], 30));

  // かわまるの地区 1〜3 と市中心部（市の紹介ページの区域図を、町丁の境界で組み立てたもの）
  const AREA_COLOR = Object.assign({ c: "#adb5bd" }, COLORS);
  const area = fc((S.area ? S.area.features : []).filter((f) => f.properties.g === G));   // 地区2 だけ
  for (const f of area.features) f.properties.color = AREA_COLOR[f.properties.g];
  m.addSource("area", { type: "geojson", data: area });
  m.addLayer({ id: "area-f", type: "fill", source: "area", paint: { "fill-color": ["get", "color"], "fill-opacity": ["match", ["get", "g"], "c", 0.18, 0.07] } });
  m.addLayer({ id: "area-l", type: "line", source: "area", paint: { "line-color": ["get", "color"], "line-width": 2, "line-opacity": 0.8 } });
  const label = (f) => {   // いちばん大きい輪の点の平均（名前を置く場所）
    const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    const ring = polys.map((p) => p[0]).sort((a, b) => b.length - a.length)[0];
    return [ring.reduce((a, c) => a + c[0], 0) / ring.length, ring.reduce((a, c) => a + c[1], 0) / ring.length];
  };
  m.addSource("area-name", { type: "geojson", data: fc(area.features.map((f) => pt(label(f), {
    name: f.properties.g === "c" ? "市中心部" : S.data.districts[f.properties.g].name, color: f.properties.color }))) });
  m.addLayer({ id: "area-name", type: "symbol", source: "area-name", maxzoom: 13.5, layout: { "text-field": ["get", "name"], "text-size": 15, "text-font": ["Noto Sans Bold"], "text-allow-overlap": true, "text-ignore-placement": true },
    paint: { "text-color": ["get", "color"], "text-halo-color": "#fff", "text-halo-width": 2 } });

  // 寄り道のスポット（はじめは出さない）
  m.addSource("spots", { type: "geojson", data: fc(d.spots.map((s, i) => pt([s.lon, s.lat], { icon: "k-" + s.kind, name: s.name || s.label, label: s.label, g: S.spotG[i] })).filter((f) => f.properties.g === G)) });
  m.addLayer({ id: "spots", type: "symbol", source: "spots", layout: { visibility: "none",
    "icon-image": ["get", "icon"], "icon-size": ["interpolate", ["linear"], ["zoom"], 12, 0.4, 16, 0.75], "icon-allow-overlap": true,
    "text-field": ["step", ["zoom"], "", 15.5, ["get", "name"]], "text-size": 10, "text-offset": [0, 1.3], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true },
    paint: { "text-color": "#495057", "text-halo-color": "#fff", "text-halo-width": 1.2 } });
  // かわまるのバス停（全部）
  const stopF = [];
  for (const s of d.districts[G].stops) stopF.push(pt([d.stops[s].lon, d.stops[s].lat], { id: s, g: G, name: d.stops[s].name }));
  m.addSource("stops", { type: "geojson", data: fc(stopF) });
  m.addLayer({ id: "stops", type: "symbol", source: "stops", layout: {
    "icon-image": ["concat", "stop-", ["get", "g"]], "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.35, 15, 0.75], "icon-allow-overlap": true,
    "text-field": ["step", ["zoom"], "", 15, ["get", "name"]], "text-size": 10.5, "text-offset": [0, 1.1], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true },
    paint: { "text-color": "#343a40", "text-halo-color": "#fff", "text-halo-width": 1.3 } });
  // 病院・診療所（医療情報ネット）
  m.addSource("hosps", { type: "geojson", data: fc(S.med.list.filter((x) => x.g === G).map((x) => pt([x.lon, x.lat], { id: x.id, name: x.name, kind: x.kind, g: x.g }))) });
  m.addLayer({ id: "hosps", type: "symbol", source: "hosps", layout: {
    "icon-image": "hosp",
    "icon-size": ["interpolate", ["linear"], ["zoom"], 11, 0.45, 15, 0.85], "icon-allow-overlap": true,
    "text-field": ["step", ["zoom"], "", 14, ["get", "name"]], "text-size": 11, "text-offset": [0, 1.2], "text-anchor": "top", "text-font": ["Noto Sans Regular"], "text-optional": true },
    paint: { "text-color": "#c92a2a", "text-halo-color": "#fff", "text-halo-width": 1.4 } });

  // 経路。乗り物ごとに描き分け、進む向きに流れるように動かす（flow() で破線の位置をずらす）
  //   デマンドバス: 白いふちのオレンジの実線＋その上を流れる白い光 ／ 歩き: オレンジの点線が流れる
  //   線は進む向きの左に少しずらす（左側通行）。同じ道を行って戻るとき、行きと帰りの線が左右に分かれる
  m.addSource("route", { type: "geojson", data: fc([]) });
  const isK = (k) => ["==", ["get", "kind"], k];
  m.addLayer({ id: "route-bus-case", type: "line", source: "route", filter: isK("bus"),
    layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 13, "line-offset": OFF.bus } });
  m.addLayer({ id: "route-bus", type: "line", source: "route", filter: isK("bus"),
    layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": ME, "line-width": 8, "line-offset": OFF.bus } });
  m.addLayer({ id: "route-bus-flow", type: "line", source: "route", filter: isK("bus"),
    layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": "#fff", "line-opacity": 0.75, "line-width": 3.5, "line-offset": OFF.bus, "line-dasharray": DASH.bus[0] } });
  m.addLayer({ id: "route-walk-case", type: "line", source: "route", filter: isK("walk"),
    layout: { "line-cap": "round", "line-join": "round" }, paint: { "line-color": "#fff", "line-opacity": 0.85, "line-width": 7, "line-offset": OFF.walk } });
  m.addLayer({ id: "route-walk", type: "line", source: "route", filter: isK("walk"),
    layout: { "line-cap": "butt", "line-join": "round" }, paint: { "line-color": ME, "line-width": 3.5, "line-offset": OFF.walk, "line-dasharray": DASH.walk[0] } });

  m.addSource("marks", { type: "geojson", data: fc([]) });
  m.addLayer({ id: "marks", type: "symbol", source: "marks", layout: {
    "icon-image": ["get", "icon"], "icon-anchor": "bottom", "icon-size": 0.85, "icon-allow-overlap": true,
    "text-field": ["get", "label"], "text-size": 12, "text-anchor": "top", "text-offset": [0, 0.3], "text-font": ["Noto Sans Bold"], "text-allow-overlap": false, "text-optional": true },
    paint: { "text-color": "#212529", "text-halo-color": "#fff", "text-halo-width": 1.8 } });

  m.moveLayer("area-name");
  for (const id of ["stops", "hosps", "spots"]) m.setLayoutProperty(id, "visibility", $("ly-" + id).checked ? "visible" : "none");

  m.on("click", "hosps", (e) => { const f = e.features[0]; openPopup(m, f.geometry.coordinates, hospPopup(medOf(f.properties.id))); });
  m.on("click", "stops", (e) => {
    if (m.queryRenderedFeatures(e.point, { layers: ["hosps"] }).length) return;
    const f = e.features[0]; openPopup(m, f.geometry.coordinates, stopPopup(f.properties.id));
  });
  m.on("click", "spots", (e) => {
    if (m.queryRenderedFeatures(e.point, { layers: ["hosps", "stops"] }).length) return;
    const f = e.features[0]; openPopup(m, f.geometry.coordinates, `<div class="pp"><div class="pp-kind">${esc(f.properties.label)}</div><div class="pp-name">${esc(f.properties.name)}</div><div class="pp-src">出典: OpenStreetMap</div></div>`);
  });
  for (const l of ["hosps", "stops", "spots"]) {
    m.on("mouseenter", l, () => m.getCanvas().style.cursor = "pointer");
    m.on("mouseleave", l, () => m.getCanvas().style.cursor = "");
  }
  return m;
}

async function main() {
  const get = (p) => fetch(p).then((r) => r.ok ? r.json() : null).catch(() => null);
  [S.data, S.med, S.walk, S.area] = await Promise.all([get("data/kawagoe.json"), get("data/med.json"), get("data/walk.json"), get("data/area.json")]);
  S.walk = S.walk || { p: {}, c: {} };
  S.geom[G] = (await get(`data/geom_${G}.json`)) || {};
  // 電車は使わない（経路の計算に空の時刻表を渡す）
  const rail = { stations: [], trains: { W: [], H: [] }, lines: {}, transfer: { walk: {}, same: [] } };
  trip = new Trip({ data: S.data, med: S.med, rail, walk: S.walk });
  S.spotG = S.data.spots.map(spotDistrict);
  $("from").onchange = () => setStop($("from").value);
  $("to").onchange = () => setHosp($("to").value);
  $("genre").innerHTML = `<option value="">すべて</option>` + Object.entries(GROUPS).map(([k, x]) => `<option value="${k}">${x.label}</option>`).join("");
  $("genre").onchange = () => { S.genre = $("genre").value; syncForm(); };
  $("date").onclick = () => $("pop").hidden || $("pop").dataset.kind !== "date" ? openPop("date") : closePop();
  $("time").onclick = () => $("pop").hidden || $("pop").dataset.kind !== "time" ? openPop("time") : closePop();
  $("pop-close").onclick = closePop;
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closePop(); });
  $("form").onsubmit = (e) => { e.preventDefault(); search(); };
  $("map-close").onclick = closeMapView;
  addEventListener("popstate", () => { if ($("mapwrap").classList.contains("open")) hideMapView(); });
  // PC の幅にもどしたら、開いていた全面の地図は閉じる
  matchMedia("(max-width: 900px)").addEventListener("change", (e) => { if (!e.matches && $("mapwrap").classList.contains("open")) closeMapView(); for (const m of [map, map2]) if (m) m.resize(); });
  // 表示の切り替えは、左右の地図の両方に
  for (const id of ["stops", "hosps", "spots"]) $("ly-" + id).onchange = (e) => {
    for (const m of [map, map2]) if (m) m.setLayoutProperty(id, "visibility", e.target.checked ? "visible" : "none");
  };
  setDefault();   // はじめから条件を入れておく（結果は「検索」を押してから）
  setView("form");
  syncForm();
  map = await buildMap("map");
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches) requestAnimationFrame(flow);   // 動きを減らす設定なら、線は止めておく
  drawTrace();
  fitArea();
  window.S = S; window.map = map; window.trip = trip; window.READY = true;
}
main();
