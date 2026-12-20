// デモモード（3 分以内）: 表紙 → 4 枚のスライド（背景・課題・提案・検証）→ 機能の紹介 → おわり
// ・ナレーションは画面の下の帯に出す（アプリは帯のぶんだけ縮める。何も隠さない）
// ・スライドはアプリの前面に浮かび上がる。1280×720 で作り、画面の大きさに合わせて拡大縮小する
// ・注目させるところは青い枠で囲んで点滅させる。枠は毎フレーム測り直す（ペインが動いても追いかける）
// ・各段は自分で画面を整える（前後どちらに飛んでも、説明と画面が食い違わないように）
// ・スマホ（幅 900px 以下）は、縦長のスライド（幅 520 で組む）と、スマホの画面に合わせた段で進める。
//   スマホでは地図は結果の「地図」ボタンで全面に開くので、地図で病院を押す段・左右の地図の段は飛ばし、地図を開く段を足す
// app.js の関数（search, selectBack, setDefault, syncForm, openPop, openPopup, hospPopup …）をそのまま使う
(() => {
  let PHONE = false;   // 始めたときの画面の幅で決める
  const phoneNow = () => matchMedia("(max-width: 900px)").matches;
  // ---------------------------------------------------------------- 1. 背景の数字（集計済み）
  // 左: 国土交通政策研究所『国土交通政策研究 第153号』（2019-10）図3-2-4。デマンド交通を入れている 182 市区町村が答えた、
  //     利用者の移動目的で「最もあてはまるもの」。図の値の合計は 88.4% で、残りは図に載っていない（記載なし）
  const PURPOSE = [
    ["通院", 48.4, "#f76707"],
    ["買物", 31.3, "#adb5bd"],
    ["通学", 4.4, "#ced4da"],
    ["その他", 4.3, "#dee2e6", "交流・来訪者・通勤など"],
    ["記載なし", 11.6, "#f1f3f5"],
  ];
  // 右: ODPT の乗降実績 15 サービスで、降りた乗り場の名前から行き先の種類を 6 つに分けた（2026-12-17 集計、
  //     repos/data-exploration/scripts/demand_dest_genre.py）。通院の割合が大きい 5 つ。順位は「その他」を除いた種類の中での順位
  const ODPT_MED = [
    ["埼玉県川越市", "かわまる", 32.7, 1],
    ["福井県坂井市", "イータク", 24.5, 1],
    ["群馬県安中市", "あんなカー", 23.5, 1],
    ["群馬県玉村町", "たまGO", 22.2, 2],
  ];

  const I = (n, cls = "") => `<span class="ic ic-${n} ${cls}"></span>`;
  const icStyle = document.createElement("style");   // プレゼンテーションで使うアイコン（style.css に無いもの）
  icStyle.textContent = ["cursor-default", "file-document-outline", "check-circle", "close-circle", "help-circle-outline", "clock-alert-outline",
    "arrow-right-bold", "database-outline", "play-circle-outline", "stop-circle-outline", "calendar-check", "timer-sand", "chevron-double-right",
    "account-voice", "bus-clock", "skip-previous", "skip-next", "pause", "play", "close", "van-passenger", "bus-stop", "tree", "library",
    "map-marker-path", "hospital-building", "home-variant", "walk", "coffee", "cart", "bench", "silverware-fork-knife", "book-open-variant", "hamburger", "pill", "store-24-hour", "bread-slice", "email", "bank"]
    .map((n) => `.ic-${n}{--m:url(icons/${n}.svg)}`).join("");
  document.head.appendChild(icStyle);

  // ---------------------------------------------------------------- 画面の部品
  const el = (html) => { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
  const block = el(`<div class="demo-block" aria-hidden="true"></div>`);
  const wrap = el(`<div class="stage-wrap" aria-live="polite"><div class="stage" id="demo-stage"></div></div>`);
  // スライドがあとどれくらいで次へ進むかの輪（右上）。円周 2π×9 ≒ 56.5
  const RING = 56.5;
  const ring = el(`<div class="d-ring" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" class="tk"/>
    <circle cx="12" cy="12" r="9" class="rm" stroke-dasharray="${RING}" stroke-dashoffset="0" transform="rotate(-90 12 12)"/></svg></div>`);
  const nar = el(`<div class="nar" role="region" aria-label="プレゼンテーションの操作">
      <div class="bar"></div>
      <div class="ctl">
        <button type="button" data-a="prev" title="ひとつ前へ（←）">${I("skip-previous")}</button>
        <button type="button" data-a="pause" title="一時停止（スペース）">${I("pause")}</button>
        <button type="button" data-a="next" title="つぎへ（→）">${I("skip-next")}</button>
        <span class="cnt"></span>
        <button type="button" data-a="end" title="プレゼンテーションを終わる（Esc）">${I("close")}</button>
      </div></div>`);
  const cur = el(`<div class="demo-cur"></div>`);
  // 説明の吹き出し（注目させるところの横に出し、しっぽで指す）
  const tip = el(`<div class="d-tip" role="status" aria-live="polite"><div class="d-tip-txt"></div><i class="d-tip-tail"></i></div>`);
  document.body.append(block, wrap, nar, cur, tip);
  const stage = wrap.querySelector(".stage");
  const his = [];   // 枠（いくつでも）

  // ---------------------------------------------------------------- スライド
  const LOGO = `<span class="logo"><span class="van"><span class="k">デマンド交通</span><span class="m">寄り道提案ナビ</span><span class="w l"></span><span class="w r"></span></span></span>`;
  // 表紙のキャッチコピー（2026-12-18 ユーザー指定）。「」の中だけオレンジ
  const TAG = `デマンド交通×通院の課題<br>「<em>診察が終わる時間が読めない、<i class="pt-br"></i>予約しづらい</em>」<br>を解決します`;
  function slTitle() {
    return `<section class="slide title" data-id="title">
      <div class="rise" style="--d:0">${LOGO}</div>
      <div class="d-tag rise" style="--d:1">${TAG}</div>
      <div class="d-by rise" style="--d:2"><div>公共交通オープンデータチャレンジ2026作品</div><div>coins dawn 五十嵐・中島</div></div></section>`;
  }
  function sl1() {
    // 円グラフ（12 時から時計回り）。切れ目は白い線
    let acc = 0;
    const pt = (f) => [Math.sin(f * 2 * Math.PI), -Math.cos(f * 2 * Math.PI)];
    const slices = PURPOSE.map(([nm, v, c]) => {
      const f0 = acc / 100, f1 = (acc += v) / 100, [x0, y0] = pt(f0), [x1, y1] = pt(f1);
      return `<path d="M0 0L${x0.toFixed(4)} ${y0.toFixed(4)}A1 1 0 ${f1 - f0 > .5 ? 1 : 0} 1 ${x1.toFixed(4)} ${y1.toFixed(4)}Z" fill="${c}"><title>${nm} ${v.toFixed(1)}%</title></path>`;
    }).join("");
    const leg = PURPOSE.map(([nm, v, c, sub], k) => `<div class="lg${k ? "" : " top"} rise" style="--d:${1.2 + k * 0.3}">
        <span class="sw" style="background:${c}"></span><span class="nm">${nm}${sub ? `<small>${sub}</small>` : ""}</span><span class="v">${v.toFixed(1)}%</span></div>`).join("");
    const rows = ODPT_MED.map(([city, nm, v, rk], k) => `<tr class="rise" style="--d:${2.6 + k * 0.35}">
        <td class="sv"><small>${city}</small>${nm}</td><td class="v">${v.toFixed(1)}%</td><td><span class="rk${rk === 1 ? " one" : ""}">${rk}位</span></td></tr>`).join("");
    return `<section class="slide" data-id="s1">
      <div class="kicker"><span class="d-no">1</span>背景</div>
      <h2>デマンド交通の利用目的で<i class="pt-br"></i>1番多いのは<em>通院</em></h2>
      <div class="body">
        <div class="d-col">
          <div class="d-h rise" style="--d:0"><span class="sm">デマンド交通を導入している<br>全国182市区町村へのアンケート結果：</span><span class="big">最も利用されるのは<span class="nw">「<em>市民の通院</em>」</span></span></div>
          <div class="d-pie">
            <svg class="pie rise" style="--d:.6" viewBox="-1.02 -1.02 2.04 2.04" role="img" aria-label="通院 48.4%、買物 31.3%、通学 4.4%、その他 4.3%、記載なし 11.6%">${slices}</svg>
            <div class="lgs">${leg}</div>
          </div>
          <div class="d-cite rise" style="--d:2.4">出典: 国土交通政策研究所「国土交通政策研究 第153号」（2019年10月）</div>
        </div>
        <div class="d-col">
          <div class="d-h rise" style="--d:.3"><span class="sm">ODPT公開のデマンド交通利用実績でも</span><span class="big nw">「<em>医療機関</em>」で降りる人が上位に並ぶ</span></div>
          <table class="d-tbl">
            <thead class="rise" style="--d:2.3"><tr><th>サービス</th><th>通院の割合</th><th>ランキング</th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
          <div class="d-cite rise" style="--d:4">※オープンデータでは利用目的が未公表のため、目的地のバス停名称から推定</div>
        </div>
      </div></section>`;
  }
  function sl2() {
    return `<section class="slide" data-id="s2">
      <div class="kicker"><span class="d-no">2</span>課題</div>
      <h2>診察が終わる時間が読めないから、<i class="pt-br"></i><em>デマンド交通を予約しづらい</em></h2>
      <div class="body">
        <div class="ina">
          <div class="d-h rise" style="--d:0">長野県伊那市「ぐるっとタクシー」の利用実績：<br><em>病院へは乗るのに、<span class="nw">帰りは乗らない</span></em></div>
          <div class="gt">
            <div class="gt-ttl rise" style="--d:.4">病院・診療所との行き来の件数（2020年4月〜2022年8月）</div>
            <div class="gr go rise" style="--d:.7"><div class="lb">${I("home-variant")}${I("arrow-right-bold", "arr")}${I("hospital-building")}<b>行き</b></div>
              <div class="tr"><span class="b" style="--w:1"></span><span class="v">2,063件</span></div></div>
            <div class="gr back rise" style="--d:1.1"><div class="lb">${I("hospital-building")}${I("arrow-right-bold", "arr")}${I("home-variant")}<b>帰り</b></div>
              <div class="tr"><span class="b" style="--w:${(868 / 2063).toFixed(3)}"></span><span class="v">868件</span></div></div>
          </div>
          <div class="rec rise" style="--d:1.8"><div class="who"><b>論文</b><span>今枝・安藤・金森（交通工学研究発表会、2023年）</span></div>
            <q>病院からの帰りは<mark>別手段の移動をしている人が多い</mark></q></div>
        </div>
        <div class="recs">
          <div class="recs-h rise" style="--d:2.4">${I("account-voice")}複数の自治体の会議の記録に同じ声</div>
          <div class="rec rise" style="--d:2.8"><div class="who"><b>長野県 辰野町</b><span>地域公共交通協議会 幹事会（2023年9月）</span></div>
            <q>病院などの<mark>帰りの時間が分からない時は、帰りの予約が難しい</mark></q></div>
          <div class="rec rise" style="--d:3.4"><div class="who"><b>三重県 川越町</b><span>地域公共交通会議（2024年2月）・委員の発言</span></div>
            <q>行きは予約できて良いが、病院の場合、<mark>帰りの時間がわからないので、結局、帰りは歩いて</mark>、ふれあいバスを利用したと聞いた。</q></div>
        </div>
      </div></section>`;
  }
  // 時刻の帯（はじめの条件の実際の計算結果から作る）
  function segsOf(o) {
    const out = [], st = o.steps;
    for (let j = 0; j < st.length; j++) {
      const s = st[j];
      if (s.type === "walk" && s.sec > 0) out.push({ k: "walk", a: s.t, b: s.t + s.sec });
      else if (s.type === "stay") out.push({ k: "stay", a: s.t, b: s.t + s.sec, name: s.spot.label, kind: s.spot.kind });
      else if (s.type === "waitstop" && s.sec > 0) out.push({ k: "wait", a: s.t, b: s.t + s.sec });
      else if (s.type === "board") { const al = st.slice(j + 1).find((x) => x.type === "alight"); out.push({ k: "bus", a: s.t, b: al ? al.t : s.t }); }
    }
    // 乗り場で待つ時間が手順に無いときは、すき間から作る
    out.sort((x, y) => x.a - y.a);
    for (let j = 1; j < out.length; j++) if (out[j].k === "bus" && out[j].a - out[j - 1].b >= 120)
      out.splice(j, 0, { k: "wait", a: out[j - 1].b, b: out[j].a }), j++;
    return out;
  }
  function sl3(ex) {
    const E = DEFAULT.E;
    let html = `<div class="tl rise" style="--d:3"><div class="d-ttl">たとえば（${ex.hname} → ${ex.sname}、診察が ${fmt(E)} に終わる見込み）</div>`;
    if (ex.plain && ex.rec) {
      const A = Math.floor((E - 20 * 60) / 1800) * 1800, B = Math.ceil((Math.max(ex.plain.end, ex.rec.end) + 5 * 60) / 1800) * 1800;
      const pc = (t) => ((t - A) / (B - A)) * 100;
      const bar = (s) => {
        const w = pc(s.b) - pc(s.a);
        const lab = s.k === "wait" ? `${I("timer-sand")}${w > 15 && !PHONE ? `乗り場で ${dur(s.b - s.a)} 待つ` : w > 5 ? dur(s.b - s.a) : ""}`
          : s.k === "stay" ? `${I(KIND_ICON[s.kind] || "coffee")}${s.name}で ${dur(s.b - s.a)}`
          : s.k === "bus" ? `${I("van-passenger")}${w > (PHONE ? 24 : 9) ? "かわまる" : ""}` : "";
        return `<div class="seg k-${s.k}" style="left:${pc(s.a)}%;width:${w}%">${lab}</div>`;
      };
      const row = (who, o, extra = "") => `<div class="rowt"><div class="who">${who}</div><div class="track">
          <div class="seg k-dr" style="left:0;width:${pc(E)}%">${I("hospital-building")}診察</div>${segsOf(o).map(bar).join("")}${extra}</div></div>`;
      const sl = ex.rec.slack || 0;
      html += row("寄り道なし", ex.plain);
      html += `<div style="height:50px"></div>`;
      html += row(`<span style="color:var(--brand-dark)">提案</span>`, ex.rec,
        sl > 0 ? `<div class="slack" style="left:${pc(E)}%;width:${pc(E + sl) - pc(E)}%"><span>診察が ${dur(sl)} のびても間に合う</span></div>` : "");
      const ticks = []; for (let t = A; t <= B; t += 1800) ticks.push(`<span style="left:${pc(t)}%">${fmt(t)}</span>`);
      html += `<div class="d-axis">${ticks.join("")}</div>`;
    }
    html += `</div>`;
    return `<section class="slide" data-id="s3">
      <div class="kicker"><span class="d-no">3</span>提案</div>
      <h2>帰りの便は<em>余裕をもって先に予約</em>し、<i class="pt-br"></i>空いた時間は<em>寄り道</em>に</h2>
      <div class="body"><div class="prop">
        <div class="steps3">
          <div class="st rise" style="--d:0"><div class="hd"><span class="n">1</span>帰りの便を先に予約</div><p>診察が終わる見込みより<b>遅めの便</b>を、行きと一緒に押さえておく</p><div class="ics">${I("calendar-check")}</div></div>
          <div class="d-ar rise" style="--d:.5">${I("chevron-double-right")}</div>
          <div class="st rise" style="--d:1"><div class="hd"><span class="n">2</span>早く終わったら寄り道</div><p>便までの時間を、病院のまわりの<b>カフェ・スーパー・公民館</b>などで過ごす</p>
            <div class="ics"><span style="color:var(--rest)">${I("coffee")}</span><span style="color:var(--errand)">${I("cart")}</span><span style="color:var(--sit)">${I("bench")}</span></div></div>
          <div class="d-ar rise" style="--d:1.5">${I("chevron-double-right")}</div>
          <div class="st rise" style="--d:2"><div class="hd"><span class="n">3</span>予約した便で帰る</div><p>診察がのびても、寄り道を短くするだけ。<b>便に乗り遅れない</b></p><div class="ics">${I("van-passenger")}</div></div>
        </div>${html}</div></div></section>`;
  }
  function sl4(ex) {
    const n = S.med.list.filter((h) => h.g === G).length;
    const show = ex.rec;
    return `<section class="slide" data-id="s4">
      <div class="kicker"><span class="d-no">4</span>検証</div>
      <h2>オープンデータで、<i class="pt-br"></i><em>提案が役に立つか</em>をシミュレーション</h2>
      <div class="body"><div class="flow4">
        <div class="col">
          <div class="dsrc main rise" style="--d:0"><span class="d-dot" style="background:#e03131">${I("hospital-building")}</span><b>医療情報ネット（厚生労働省）</b><span class="desc">病院・診療所の場所、外来受付の時間、休診日（地区2 の ${n} か所）</span></div>
          <div class="dsrc main rise" style="--d:.6"><span class="d-dot" style="background:var(--brand)">${I("van-passenger")}</span><b>かわまるの予約の記録</b><span class="desc">乗降実績（公共交通オープンデータセンター）。その日に実際に乗った人の予約</span></div>
          <div class="dsrc rise" style="--d:1.2"><span class="d-dot" style="background:#5c6670">${I("map-marker-path")}</span><b>OpenStreetMap</b><span class="desc">寄り道の場所と、歩く道・車の道</span></div>
        </div>
        <div class="d-ar rise" style="--d:1.6">${I("arrow-right-bold")}</div>
        <div class="sim rise" style="--d:2"><div class="hd">${I("database-outline")}シミュレーション</div>
          <ol><li>その日の<b>実際の予約</b>を、配車の計算で受け付け直し、車の動きを再現する</li>
            <li>そこへ<b>帰りの予約</b>を差し込み、取れる便を探す</li>
            <li>便までの時間に、<b>開いていて歩いて行ける</b>寄り道の場所を探す</li></ol></div>
        <div class="d-ar rise" style="--d:2.6">${I("arrow-right-bold")}</div>
        <div class="outc rise" style="--d:3"><div class="hd">帰りの経路の候補</div>
          ${show ? `<div class="d-tm">${fmt(show.start)} → ${fmt(show.end)}</div><div class="d-ln">${esc(show.spot.s.label)} ${dur(show.stay)}</div>
          <span class="ok">診察が ${dur(show.slack || 0)} のびても間に合う</span>` : ""}
          <div class="tabs3"><span class="on">カフェ</span><span>スーパー</span><span>公民館</span></div></div>
      </div></div></section>`;
  }
  function slEnd() {
    return `<section class="slide title closing" data-id="end">
      <div class="rise" style="--d:0">${LOGO}</div>
      <div class="d-tag rise" style="--d:1">${TAG}</div>
      <div class="d-try rise" style="--d:1.6">病院や日付、時刻を変えて、<i class="pt-br"></i>ほかの帰り方も試してみてください<span>https://coins-dawn.github.io/demand-bus-detour-suggestion/</span></div>
      <div class="credit rise" style="--d:2">
        <div><b>デマンド交通</b>かわまる 運行情報・乗降実績（埼玉県川越市、提供 順風路株式会社）公共交通オープンデータセンター、CC BY 4.0</div>
        <div><b>病院・診療所</b>医療情報ネット（厚生労働省）公共データ利用規約 第1.0版</div>
        <div><b>地区のエリア</b>国勢調査 2020 小地域境界（e-Stat、総務省統計局）を加工</div>
        <div><b>寄り道の場所・道路・地図</b>© OpenStreetMap contributors（ODbL）、OpenFreeMap（© OpenMapTiles）</div></div></section>`;
  }

  let slideOn = null;
  function fitStage() {
    const h = wrap.clientHeight, w = window.innerWidth;   // 帯が隠れる段は、画面の高さいっぱい
    if (PHONE) {   // 縦長: 幅 520 で組み、高さは画面の縦横の比に合わせる
      const W = 520; stage.style.width = W + "px"; stage.style.height = Math.round(W * h / w) + "px";
      stage.style.transform = `translate(-50%, -50%) scale(${(w / W) * 0.94})`;
    } else {
      stage.style.width = stage.style.height = "";
      stage.style.transform = `translate(-50%, -50%) scale(${Math.min(w / 1280, h / 720) * 0.93})`;
    }
  }
  function showSlide(id) {
    wrap.classList.add("on");
    fitStage();
    const next = stage.querySelector(`.slide[data-id="${id}"]`);
    if (slideOn && slideOn !== next) { const o = slideOn; o.classList.remove("on"); o.classList.add("out"); setTimeout(() => o.classList.remove("out"), 700); }
    if (next && slideOn !== next) {
      void next.offsetWidth;
      next.classList.add("on");
    }
    slideOn = next;
  }
  function hideSlides() {
    wrap.classList.remove("on");
    if (slideOn) { const o = slideOn; o.classList.remove("on"); }
    slideOn = null;
  }

  // ---------------------------------------------------------------- 枠・指・ナレーション
  let marks = null;   // () => 要素の配列
  function mark(fn) { marks = fn; for (const h of his) h.style.display = "none"; }
  function trackMarks() {
    if (D.on) requestAnimationFrame(trackMarks);
    const els = marks ? (marks() || []).filter(Boolean) : [];
    while (his.length < els.length) { const h = el(`<div class="demo-hi"></div>`); document.body.appendChild(h); his.push(h); }
    his.forEach((h, k) => {
      const e = els[k];
      const r = e && e.getBoundingClientRect();
      const lim = window.innerHeight - nar.offsetHeight;
      if (!r || !r.width || !r.height || r.bottom < 0 || r.top > lim) { h.style.display = "none"; return; }
      const p = 7, top = Math.max(4, r.top - p), bot = Math.min(lim - 4, r.bottom + p);
      h.style.display = "block";
      h.style.left = (r.left - p) + "px"; h.style.top = top + "px";
      h.style.width = (r.width + 2 * p) + "px"; h.style.height = Math.max(0, bot - top) + "px";
    });
    placeTip(window.innerHeight - (document.body.classList.contains("quiet") ? 0 : nar.offsetHeight));
  }
  let curXY = null;
  function curTo(x, y) {
    cur.classList.add("on");
    if (!curXY) { cur.style.transition = "none"; cur.style.transform = `translate(${window.innerWidth * 0.62}px, ${window.innerHeight * 0.55}px)`; void cur.offsetWidth; cur.style.transition = ""; }
    curXY = [x, y];
    cur.style.transform = PHONE ? `translate(${x - 18}px, ${y - 18}px)` : `translate(${x - 7}px, ${y - 3}px)`;
    return wait(850);
  }
  const center = (e) => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; };
  async function tap(e, fn) {
    if (!e) return;
    const tok = D.token, ok = () => D.on && tok === D.token;   // 段を飛ばしたら、前の段の操作はしない
    const [x, y] = Array.isArray(e) ? e : center(e);
    await curTo(x, y);
    if (!ok()) return;
    const rp = el(`<div class="demo-ripple"></div>`); rp.style.left = x + "px"; rp.style.top = y + "px";
    document.body.appendChild(rp); setTimeout(() => rp.remove(), 700);
    await wait(180);
    if (ok() && fn) await fn();
  }
  const curOff = () => { cur.classList.remove("on"); };
  // ---------------------------------------------------------------- 吹き出し
  // 段の説明は、画面の下ではなく、注目させるところの横に出す（説明と画面を行き来させない）。
  // 置き場所は 右 → 左 → 下 → 上 の順に、はみ出さないところ。どこにも入らない大きな相手（左右の地図など）は、相手の中の上のほう。
  let tipAt = null, tipSide = null, tipAlign = "center", tipSeq = 0, tipFresh = true;
  // 一文ずつ行を分ける。「75 か所」「53分」「11:00 の便」のような数と単位は、途中で折り返さない
  const bySentence = (html) => html.replace(/｜/g, "").replace(/\d[\d,.:]*(?:\s?(?:か所|分|件|人|%))?/g, (m) => `<span class="nw">${m}</span>`)
    .split("。").filter((t) => t.trim()).map((t) => `<span class="s">${t}。</span>`).join("");
  function tipSay(st) {
    const seq = ++tipSeq, html = st && !st.slide && st.html ? st.html() : "";
    tip.classList.remove("on"); tipAt = null;
    if (!html) return;
    setTimeout(() => {   // 消えてから中身を入れ替える
      if (seq !== tipSeq || !D.on) return;
      tip.querySelector(".d-tip-txt").innerHTML = bySentence(html);
      const o = st.tip || {};
      tipAt = o.at || (() => (marks ? marks() : []));
      tipSide = o.side || null; tipAlign = o.align || "center"; tipFresh = true;
    }, 220);
  }
  function unionRect(list) {
    const rs = list.filter(Boolean).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    if (!rs.length) return null;
    const l = Math.min(...rs.map((r) => r.left)), t = Math.min(...rs.map((r) => r.top));
    const rr = Math.max(...rs.map((r) => r.right)), b = Math.max(...rs.map((r) => r.bottom));
    return { left: l, top: t, right: rr, bottom: b };
  }
  function placeTip(lim) {
    let r = null;
    if (tipAt) { const a = tipAt(); r = unionRect(Array.isArray(a) ? a : [a]); }
    if (r) { r.top = Math.max(0, r.top); r.bottom = Math.min(lim, r.bottom); if (r.bottom - r.top < 8) r = null; }
    if (!r) { tip.classList.remove("on"); tipFresh = true; return; }
    const W = window.innerWidth, m = 14, g = 26, bw = tip.offsetWidth, bh = tip.offsetHeight;
    const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2;
    const cyx = (v, a, b) => Math.max(a, Math.min(v, b));
    const y0 = cyx(tipAlign === "top" ? r.top + 56 : cy - bh / 2, m, lim - bh - m), x0 = cyx(cx - bw / 2, m, W - bw - m);
    const at = {
      right: () => r.right + g + bw <= W - m && [r.right + g, y0],
      left: () => r.left - g - bw >= m && [r.left - g - bw, y0],
      bottom: () => r.bottom + g + bh <= lim - m && [x0, r.bottom + g],
      top: () => r.top - g - bh >= m && [x0, r.top - g - bh],
      inside: () => [x0, cyx(r.top + 64, m, lim - bh - m)],
    };
    let side = "inside", pos = null;
    const want = typeof tipSide === "function" ? tipSide() : tipSide;
    for (const s of [want, "right", "left", "bottom", "top", "inside"]) { if (s && (pos = at[s]())) { side = s; break; } }
    if (tipFresh) tip.style.transition = "none";   // 出たばかりのときは、前の場所から滑らせない
    tip.dataset.side = side;
    tip.style.left = Math.round(pos[0]) + "px"; tip.style.top = Math.round(pos[1]) + "px";
    const tail = tip.querySelector(".d-tip-tail");   // しっぽは相手の真ん中を指す
    if (side === "right" || side === "left") { tail.style.top = cyx(cy - pos[1], 22, bh - 22) + "px"; tail.style.left = ""; }
    else if (side === "top" || side === "bottom") { tail.style.left = cyx(cx - pos[0], 22, bw - 22) + "px"; tail.style.top = ""; }
    if (tipFresh) { void tip.offsetWidth; tip.style.transition = ""; tipFresh = false; }
    tip.classList.add("on");
  }

  // ---------------------------------------------------------------- 画面を整える
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const fld = (id) => $(id) && $(id).closest(".fld");
  // 検索は時間がかかることがある（右の地図をはじめて作るとき）。終わる前に次の段が画面を変えないように待つ
  const doSearch = () => (D.searching = search().finally(() => { D.searching = null; }));
  async function settle() { if (D.searching) await D.searching.catch(() => {}); }
  // ペインを動かし、止まるまで待つ（止まる前に指の行き先を測ると、ずれる）。スマホはページ全体が動く
  async function scrollPane(e, block = "start") {
    const pane = $("pane"); if (!e) return;
    const vt = PHONE ? 0 : pane.getBoundingClientRect().top;
    const vh = PHONE ? window.innerHeight - nar.offsetHeight : pane.clientHeight;
    const now = () => (PHONE ? window.scrollY : pane.scrollTop);
    const max = PHONE ? document.documentElement.scrollHeight - window.innerHeight : pane.scrollHeight - pane.clientHeight;
    const r = e.getBoundingClientRect();
    let top = now() + (r.top - vt) - (block === "start" ? 10 : (vh - r.height) / 2);
    top = Math.max(0, Math.min(top, max));
    if (Math.abs(top - now()) < 2) return;
    (PHONE ? window : pane).scrollTo({ top, behavior: "smooth" });
    for (let k = 0; k < 30; k++) { await wait(50); if (Math.abs(now() - top) < 2) break; }
  }
  // スマホの全面の地図
  const mapOpen = () => $("mapwrap").classList.contains("open");
  async function closeMap() { if (mapOpen()) { closeMapView(); await wait(300); } }
  async function openMap() {
    const i = spotIdx(); if (i >= 0 && S.backSel !== S.back.opts[i]) selectBack(i);
    if (!mapOpen()) { openMapView(); await wait(800); }
  }
  async function toForm() {
    await settle();
    closePop(); if (popup) popup.remove();
    if (S.view === "back") clearResults();
    setDefault(); S.genre = ""; syncForm(); drawTrace(); fitArea();
    await scrollPane($("pane").firstElementChild);
  }
  async function toResults(genre = "", keepMap = false) {
    await settle();
    closePop(); if (popup) popup.remove();
    if (!keepMap) await closeMap();
    setDefault(); S.genre = genre; syncForm();
    if (S.view !== "back" || S.key !== condKey()) await doSearch();
    // スライダーを動かした段から戻ってきたら、はじめの位置に戻す
    const r = S.back;
    if (r && r.pickAt && r.X !== r.X0) { setSpots(r.X0); $("slk-in").value = r.X0 / 60; selectBack(r.opts.length > 1 ? 1 : 0); }
  }
  const spotIdx = (kind) => {
    const o = S.back ? S.back.opts : [];
    const k = kind ? o.findIndex((x) => x.kind === "spot" && x.spot.s.kind === kind) : -1;
    return k >= 0 ? k : o.findIndex((x) => x.kind === "spot");
  };
  const tabOf = (i) => $("back-tabs").querySelector(`.tab[data-i="${i}"]`);
  async function pickTab(i) {
    if (i < 0) return;
    await scrollPane($("spot-sec"));
    await tap(tabOf(i), () => selectBack(i));
  }

  // ---------------------------------------------------------------- 段（ms はその段を見せる長さ）
  let EX = null;   // はじめの条件の計算結果（スライドの例に使う）
  // pc: PC だけの段、phone: スマホだけの段
  const ALL = [
    // 表紙と 4 枚のスライドは、下の帯に文章を出さない（スライドと字幕の両方を読ませない）。帯は下に隠れる
    { chap: "はじめに", ms: 7000, slide: "title", prep: toForm, quiet: true },
    { chap: "背景", ms: 14000, slide: "s1", prep: toForm, quiet: true },
    { chap: "課題", ms: 12000, slide: "s2", prep: toForm, quiet: true },
    { chap: "提案", ms: 13000, slide: "s3", prep: toForm, quiet: true },
    { chap: "検証", ms: 12000, slide: "s4", prep: toForm, quiet: true },
    { chap: "使い方", ms: 8000, prep: toForm, mark: () => [fld("to"), fld("from")],
      html: () => `ここからは使い方です。まず、通う<b>病院</b>と、<b>家の近くのバス停</b>を選びます。かわまるの地区2 の病院・診療所 ${S.med.list.filter((h) => h.g === G).length} か所から選べます。` },
    { chap: "使い方", ms: 9000, pc: true, prep: toForm, mark: () => [document.querySelector(".maplibregl-popup-content")],
      act: async () => {
        await wait(400);
        const c = map.getContainer().getBoundingClientRect(), p = map.project(xy("h" + S.hosp));
        await tap([c.left + p.x, c.top + p.y - 22], () => openPopup(map, xy("h" + S.hosp), hospPopup(medOf(S.hosp))));
      },
      html: () => "地図で病院を押すと、｜<b>医療情報ネット</b>の外来受付の時間や休診日、診療科が出ます。ここから病院を選ぶこともできます。" },
    { chap: "使い方", ms: 8000, prep: toForm, mark: () => [$("pop").hidden ? fld("date") : $("pop")],
      act: () => tap($("date"), () => openPop("date")),
      html: () => "日付はカレンダーで選びます。色は、その日のかわまるの<b>混み具合（実績）</b>です。病院が休みの日には「休診」と出ます。" },
    { chap: "使い方", ms: 8000, prep: toForm, mark: () => [fld("time"), fld("genre")],
      html: () => "診察が終わる<b>見込みの時刻</b>と、<b>寄り道のジャンル</b>を選びます。ジャンルは、｜落ち着ける場所・ついでの用事・座って待てる場所の 3 つです。" },
    { chap: "使い方", ms: 6000, prep: toForm, mark: () => [$("go")],
      act: () => tap($("go"), () => doSearch()),
      html: () => "「検索」を押すと、帰りの経路の候補が出ます。" },
    { chap: "使い方", ms: 8000, pc: true, prep: () => toResults(), mark: () => [$("map"), $("map2")],
      act: async () => { const i = spotIdx(); if (i >= 0 && S.backSel !== S.back.opts[i]) selectBack(i); },
      html: () => "地図は左右に分かれます。<b>左は経路の全体</b>、<b>右は寄り道のまわり</b>を拡大した地図です。" },
    { chap: "使い方", ms: 9000, prep: () => toResults(), mark: () => [$("plain-body")],
      act: async () => { await scrollPane($("res")); await tap($("plain-body").querySelector(".tp-time"), () => selectBack(0)); },
      html: () => {
        const o = S.back && S.back.opts[0];
        if (!o || o.kind === "spot") return "いちばん上は、寄り道しないで帰る経路です。";
        return mins(o.gap) > 10 ? `いちばん上は、寄り道しないで帰る経路。${fmt(S.E)} に診察が終わっても、｜帰りの便まで<b>乗り場で ${dur(o.gap)} 待ちます</b>。`
          : "いちばん上は、寄り道しないで帰る経路です。";
      } },
    { chap: "使い方", ms: 8000, prep: () => toResults(), mark: () => [$("back-tabs")],
      act: () => pickTab(spotIdx()),
      html: () => "その下が、<b>寄り道して帰る</b>経路です。タブに、立ち寄る場所の種類と、そこで過ごす長さが出ます。" },
    { chap: "使い方", ms: 10000, prep: async () => { await toResults(); const i = spotIdx(); if (i >= 0) selectBack(i); },
      mark: () => [$("back-body").querySelector(".tp-head")],
      act: () => scrollPane($("spot-sec")),
      html: () => {
        const o = S.backSel; if (!o || o.kind !== "spot") return "寄り道して帰る経路です。";
        const b = o.steps.find((s) => s.type === "board");
        return `たとえば${esc(o.spot.s.name || o.spot.s.label)}で ${dur(o.stay)} 過ごし、${b ? fmt(b.t) + " の便で" : ""}帰ります。帰りの便を遅めにしたぶん、｜<b>診察が ${dur(o.slack || 0)} のびても間に合います</b>。`;
      } },
    // スマホ: 結果の「地図」ボタンで、地図を全面に開く（上＝経路の全体、下＝寄り道のまわり）
    { chap: "使い方", ms: 9000, phone: true,
      prep: async () => { await toResults(); const i = spotIdx(); if (i >= 0 && S.backSel !== S.back.opts[i]) selectBack(i); await scrollPane($("spot-sec")); },
      mark: () => (mapOpen() ? [$("map"), $("map2")] : [$("back-body").querySelector(".map-open")]),
      tip: { at: () => (mapOpen() ? $("map2") : $("back-body").querySelector(".map-open")), side: () => (mapOpen() ? "top" : null) },
      act: async () => { const b = $("back-body").querySelector(".map-open"); await wait(600); await tap(b, () => b.click()); },
      html: () => "「地図」を押すと、地図が画面いっぱいに開きます。<b>上は経路の全体</b>、<b>下は寄り道のまわり</b>を拡大した地図です。" },
    { chap: "使い方", ms: 9000, phone: true, prep: async () => { await toResults("", true); await openMap(); },
      mark: () => [$("map2")], tip: { side: "top" },
      html: () => "地図の線は<b>進む向きに流れます</b>。オレンジの実線がかわまる、点線が歩く道。下の地図で、病院から寄り道の場所、乗り場までの道が分かります。" },
    { chap: "使い方", ms: 9000, pc: true, prep: async () => { await toResults(); const i = spotIdx(); if (i >= 0 && S.backSel !== S.back.opts[i]) selectBack(i); },
      mark: () => [$("map2")], tip: { side: "left", align: "top" },
      html: () => "地図の線は<b>進む向きに流れます</b>。オレンジの実線がかわまる、点線が歩く道。右の地図で、｜病院から寄り道の場所、乗り場までの道が分かります。" },
    { chap: "使い方", ms: 7000, prep: () => toResults(), mark: () => (PHONE ? [$("back-tabs").querySelector(".tab.on")] : [$("back-tabs").querySelector(".tab.on"), $("map")]),
      tip: { at: () => $("back-tabs") },
      act: () => pickTab(spotIdx("supermarket")),
      html: () => (PHONE ? "タブを切り替えると、ほかの寄り道の経路に変わります。「地図」を押すと、その経路の地図が開きます。" : "タブを切り替えると、地図もその経路に変わります。") },
    // スライダー: いちばん左の目盛り（早い便）へ動かす。寄り道は、短く寄れる種類に入れ替わる
    { chap: "使い方", ms: 9000, prep: async () => { await toResults(); await scrollPane($("spot-sec")); }, mark: () => [$("slk")],
      act: async () => {
        const r = S.back, tok = D.token;
        if (!r || !r.ticks || r.ticks.length < 2) return;
        const inp = $("slk-in"), b = inp.getBoundingClientRect(), y = b.top + b.height / 2;
        const px = (X) => b.left + 8 + (X / 3600) * (b.width - 16);
        await wait(1200);
        await tap([px(r.X), y]);
        await curTo(px(r.ticks[0]), y);
        if (!D.on || tok !== D.token) return;
        inp.value = r.ticks[0] / 60; inp.dispatchEvent(new Event("input"));
      },
      html: () => {
        const r = S.back, a = r && r.ticks && r.ticks.length > 1 ? r.pickAt(r.ticks[0]) : [];
        const names = [...new Set(a.map((o) => (SHORT[o.spot.s.label] || o.spot.s.label).replace("<wbr>", "")))].slice(0, 2).join("・");
        return `スライダーで、<b>診察がのびても間に合う長さ</b>を選べます。｜短くすると早い便になり、寄り道は${names ? `<b>${names}</b>など、` : ""}短く寄れる場所に変わります。`;
      } },
    { chap: "使い方", ms: 9000, prep: () => toResults(), mark: () => [fld("genre")],
      act: async () => {
        await scrollPane($("pane").firstElementChild);
        await tap($("genre"), async () => { S.genre = "sit"; syncForm(); });
        await wait(900);
        await tap($("go"), async () => { await doSearch(); await scrollPane($("spot-sec")); mark(() => [$("back-tabs")]); });
      },
      html: () => "ジャンルを<b>「座って待てる場所」</b>にすると、｜公民館や公園など、座って待てるところに絞り込めます。" },
    { chap: "おわりに", ms: 6000, slide: "end", quiet: true },
  ];
  const stepsFor = (ph) => ALL.filter((s) => !(ph ? s.pc : s.phone));
  let STEPS = stepsFor(false), TOTAL = STEPS.reduce((a, s) => a + s.ms, 0);

  // ---------------------------------------------------------------- 進め方
  const D = { on: false, i: -1, token: 0, timer: null, start: 0, left: 0, paused: false, searching: null };
  function progress() {
    const done = STEPS.slice(0, D.i).reduce((a, s) => a + s.ms, 0);
    const st = STEPS[D.i], el2 = st ? Math.min(st.ms, D.paused ? st.ms - D.left : performance.now() - D.start) : 0;
    nar.querySelector(".bar").style.width = ((done + el2) / TOTAL * 100) + "%";
    nar.querySelector(".cnt").textContent = `${D.i + 1} / ${STEPS.length}`;
    // スライドの右上の輪: その段の残り時間のぶんだけ残る（「終電のあと」の字幕の輪と同じ）。止めているあいだは止まる
    if (st && st.slide) ring.querySelector(".rm").style.strokeDashoffset = (RING * el2 / st.ms).toFixed(2);
    if (D.on) setTimeout(progress, 250);
  }
  async function go(i) {
    if (!D.on) return;
    if (i >= STEPS.length) return end();
    D.i = Math.max(0, i);
    const st = STEPS[D.i], tok = ++D.token;
    clearTimeout(D.timer); D.paused = false; setPauseIcon();
    mark(null);
    document.body.classList.toggle("quiet", !!st.quiet);
    if (st.slide) showSlide(st.slide); else { hideSlides(); }
    if (st.slide) {   // 輪は満ちた状態から。前の段の残りから巻き戻る動きは見せない
      const rm = ring.querySelector(".rm"); rm.style.transition = "none"; rm.style.strokeDashoffset = "0"; void rm.getBoundingClientRect(); rm.style.transition = "";
    }
    curOff();   // 押す段だけ、指を出す
    const t0 = performance.now();
    try { if (st.prep) await st.prep(); } catch (e) { console.error(e); }
    if (!D.on || tok !== D.token) return;
    const ms = Math.max(st.ms * 0.6, st.ms - (performance.now() - t0));   // 整えるのにかかった時間は差し引く
    tipSay(st);
    if (st.mark) mark(st.mark);
    D.start = performance.now() - (st.ms - ms); D.left = ms; D.tick = performance.now();
    if (!D.hold) D.timer = setTimeout(() => go(D.i + 1), ms);   // hold: 撮るときに段を止めておく
    if (st.act) Promise.resolve().then(() => tok === D.token && st.act()).catch((e) => console.error(e));
  }
  function setPauseIcon() { nar.querySelector('[data-a="pause"]').innerHTML = I(D.paused ? "play" : "pause"); }
  function pause() {
    if (!D.on) return;
    if (!D.paused) { D.paused = true; clearTimeout(D.timer); D.left = Math.max(0, D.left - (performance.now() - D.tick)); }
    else { D.paused = false; D.tick = performance.now(); D.start = D.tick - (STEPS[D.i].ms - D.left); D.timer = setTimeout(() => go(D.i + 1), D.left); }
    setPauseIcon();
  }
  async function loadFont() {
    if (!document.getElementById("zmg-demo")) {
      try {
        const css = await (await fetch("https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@700&display=swap")).text();
        const st = document.createElement("style"); st.id = "zmg-demo";
        st.textContent = css.replace(/font-family:\s*'Zen Maru Gothic'/g, "font-family: 'ZMG Demo'");
        document.head.appendChild(st);
      } catch (e) { /* 読めなければ丸ゴシックの代わりの字で */ }
    }
    await Promise.race([document.fonts.load("700 40px 'ZMG Demo'", stage.textContent.slice(0, 2000)), wait(3000)]).catch(() => {});
  }
  // "20260711" → 「2026年7月11日（土）」
  const dateJa = (d) => { const x = S.data.days.find((y) => y.date === d); return `${+d.slice(0, 4)}年${+d.slice(4, 6)}月${+d.slice(6)}日${x ? `（${x.wd}）` : ""}`; };
  async function example() {
    await loadDoor(G);
    const r = trip.back(DEFAULT.hosp, DEFAULT.stop, DEFAULT.E, { buffer: true, group: null });
    const opts = r.opts.filter((o) => o.kind !== "taxi" && o.kind !== "wait");
    const spots = opts.filter((o) => o.kind === "spot");
    return { plain: opts.find((o) => o.kind !== "spot"), rec: spots.find((o) => (o.slack || 0) >= 15 * 60) || spots[0],
      hname: medOf(DEFAULT.hosp).name, sname: stopName(DEFAULT.stop), date: dateJa(DEFAULT.date) };
  }
  async function start() {
    if (D.on || !window.READY) return;
    const btn = $("demo-btn"); btn.disabled = true;
    PHONE = phoneNow();
    STEPS = stepsFor(PHONE); TOTAL = STEPS.reduce((a, s) => a + s.ms, 0);
    stage.classList.toggle("pt", PHONE);
    document.body.classList.toggle("demo-phone", PHONE);
    await toForm();
    EX = await example();
    stage.innerHTML = slTitle() + sl1() + sl2() + sl3(EX) + sl4(EX) + slEnd(); stage.appendChild(ring);
    await loadFont();
    btn.disabled = false;
    D.on = true; D.paused = false; curXY = null;
    document.body.classList.add("demo");
    for (const m of [map, map2]) if (m) m.resize();
    fitArea();
    requestAnimationFrame(trackMarks); progress();
    go(0);
  }
  function end() {
    D.on = false; D.token++; clearTimeout(D.timer);
    mark(null); curOff(); hideSlides(); tipSay(null);
    if (mapOpen()) closeMapView();
    document.body.classList.remove("demo", "quiet", "demo-phone");
    setTimeout(() => { for (const m of [map, map2]) if (m) m.resize(); if (S.view !== "back") fitArea(); }, 50);
  }
  window.DEMO = { start, end, go: (i) => go(i), get steps() { return STEPS.length; }, get total() { return TOTAL; }, state: D, get phone() { return PHONE; } };

  $("demo-btn").onclick = () => (D.on ? end() : start());
  nar.querySelector(".ctl").onclick = (e) => {
    const a = e.target.closest("button"); if (!a) return;
    ({ prev: () => go(D.i - 1), next: () => go(D.i + 1), pause, end })[a.dataset.a]();
  };
  document.addEventListener("keydown", (e) => {
    if (!D.on) return;
    if (e.key === "ArrowRight") { e.preventDefault(); go(D.i + 1); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); go(D.i - 1); }
    else if (e.key === " ") { e.preventDefault(); pause(); }
    else if (e.key === "Escape") end();
  });
  window.addEventListener("resize", () => { if (D.on) fitStage(); });
})();
