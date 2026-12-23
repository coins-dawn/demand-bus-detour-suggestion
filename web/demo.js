// デモモード: 表紙 → 5 つのスライド（概要・背景・課題・アイディア・利用しているオープンデータ）→ 機能の紹介 → おわり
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
  // 2026-12-23 ユーザーの Google スライド（「デマンド交通 寄り道提案シミュレーション」8 枚）をもとに作り直した。
  // 中身・順番・イラストはそのスライドのもの。見た目と字はこちらで整えた。見出しには句読点を付けない
  // 同じ見出しで中身だけ替わるスライド（背景・課題）は、段の ph で中身（.ph）を切り替える
  const TITLE = `<span class="t-k">デマンド交通</span><span class="t-m">寄り道提案シミュレーション</span>`;
  const BY = `<div>公共交通オープンデータチャレンジ2026作品</div><div>coins dawn 五十嵐・中島</div>`;
  // 表紙・おわりのキャッチコピー（2026-12-18 ユーザー指定）。「」の中だけオレンジ
  const TAG = `デマンド交通×通院の課題<br>「<em>診察が終わる時間が読めない、<i class="pt-br"></i>予約しづらい</em>」<br>を解決します`;
  const IMG = (f, alt, cls = "") => `<img class="ill ${cls}" src="img/${f}.webp?v=${V}" alt="${alt}">`;
  const EMO = (n) => `<img class="emo" src="img/emoji-${n}.svg" alt="">`;
  // 吹き出し。t はしっぽの向き（b 下・l 左・r 右）、at は図の中の置き場所（CSS の left/top など）
  const BUB = (html, t, at, d) => `<div class="bub t-${t} rise2" style="${at};--d:${d}">${html}</div>`;
  const kick = (n, s) => `<div class="kicker"><span class="d-no">${n}</span>${s}</div>`;
  function slTitle() {
    return `<section class="slide title" data-id="title">
      <div class="cv-txt">
        <h1 class="d-ttl rise" style="--d:0">${TITLE}</h1>
        <div class="d-by rise" style="--d:1">${BY}</div>
      </div>
      <div class="cv-ill rise" style="--d:.6">${IMG("idea-phone", "スマホを見て思いつく人")}</div></section>`;
  }
  function slOverview() {
    const row = (lead, html, d) => `<li class="rise" style="--d:${d}">${lead}<span>${html}</span></li>`;
    const dot = `<i class="dt"></i>`;
    return `<section class="slide" data-id="ov">
      ${kick(1, "応募作品の概要")}
      <div class="body ov">
        <ul class="ov-card">
          ${row(EMO("light-bulb"), `オープンデータで<em>デマンド交通 × 通院</em>の課題を解決するアイディアを考案`, 0)}
          ${row(EMO("pleading-face"), `toC向けサービスを実装したい！・・・しかし、サービスに必要な<span class="nw">「デマンド交通のリアルタイム予約状況」</span>がオープンデータで公開されていない`, .8)}
        </ul>
        <div class="ov-ar rise" style="--d:2.2">${I("arrow-right-bold")}</div>
        <ul class="ov-card">
          ${row(dot, `予約状況を、オープンデータで公開されている<span class="nw">「<em>デマンド交通の利用実績</em>」</span>で代替した<em>toCサービスのシミュレーション</em>を開発`, 2.8)}
          ${row(dot, `アイディアの有用性を検証できるWebサイトを構築しました`, 3.6)}
        </ul>
        <div class="ov-ar rise" style="--d:5">${I("arrow-right-bold")}</div>
        <ul class="ov-card ask">
          ${row(dot, `いい感じなら、ぜひ<b>リアルタイム予約状況の公開</b>を検討してください！<span class="to">＞ デマンド交通事業者の皆さま</span>`, 5.6)}
        </ul>
      </div></section>`;
  }
  function slBg() {
    // 円グラフ（12 時から時計回り）。切れ目は白い線
    let acc = 0;
    const pt = (f) => [Math.sin(f * 2 * Math.PI), -Math.cos(f * 2 * Math.PI)];
    const slices = PURPOSE.map(([nm, v, c]) => {
      const f0 = acc / 100, f1 = (acc += v) / 100, [x0, y0] = pt(f0), [x1, y1] = pt(f1);
      return `<path d="M0 0L${x0.toFixed(4)} ${y0.toFixed(4)}A1 1 0 ${f1 - f0 > .5 ? 1 : 0} 1 ${x1.toFixed(4)} ${y1.toFixed(4)}Z" fill="${c}"><title>${nm} ${v.toFixed(1)}%</title></path>`;
    }).join("");
    const leg = PURPOSE.map(([nm, v, c, sub], k) => `<div class="lg${k ? "" : " top"} rise2" style="--d:${1.4 + k * 0.25}">
        <span class="sw" style="background:${c}"></span><span class="nm">${nm}${sub ? `<small>${sub}</small>` : ""}</span><span class="v">${v.toFixed(1)}%</span></div>`).join("");
    const rows = ODPT_MED.map(([city, nm, v, rk], k) => `<tr class="rise2" style="--d:${1.2 + k * 0.3}">
        <td class="sv"><small>${city}</small>${nm}</td><td class="v">${v.toFixed(1)}%</td><td><span class="rk${rk === 1 ? " one" : ""}">${rk}位</span></td></tr>`).join("");
    return `<section class="slide" data-id="bg">
      ${kick(2, "背景")}
      <h2>デマンド交通の利用目的で<i class="pt-br"></i>1番多いのは<em>通院</em></h2>
      <div class="body bg">
        <div class="bg-ill rise" style="--d:.4">${IMG("walk-to-hospital", "バス停から病院へ歩く人")}</div>
        <div class="phs">
          <div class="ph d-col" data-ph="1">
            <div class="d-h rise2" style="--d:0"><span class="sm">デマンド交通を導入済の全国182自治体へのアンケート結果：</span><span class="big">最も利用されるのは<span class="nw">「<em>市民の通院</em>」</span></span></div>
            <div class="d-pie">
              <svg class="pie rise2" style="--d:.7" viewBox="-1.02 -1.02 2.04 2.04" role="img" aria-label="通院 48.4%、買物 31.3%、通学 4.4%、その他 4.3%、記載なし 11.6%">${slices}</svg>
              <div class="lgs">${leg}</div>
            </div>
            <div class="d-cite rise2" style="--d:2.8">出典: 国土交通政策研究所「国土交通政策研究 第153号」（2019年10月）</div>
          </div>
          <div class="ph d-col" data-ph="2">
            <div class="d-h rise2" style="--d:0"><span class="sm">ODPT公開のデマンド交通利用実績でも</span><span class="big nw">「<em>医療機関</em>」で降りる人が上位に並ぶ</span></div>
            <table class="d-tbl">
              <thead class="rise2" style="--d:.8"><tr><th>サービス</th><th>通院の割合</th><th>ランキング</th></tr></thead>
              <tbody>${rows}</tbody>
            </table>
            <div class="d-cite rise2" style="--d:2.6">※オープンデータでは利用目的が未公表のため、目的地のバス停名称から推定</div>
          </div>
        </div>
      </div></section>`;
  }
  function slIssue() {
    return `<section class="slide" data-id="issue">
      ${kick(3, "デマンド交通 × 通院の課題")}
      <h2><em>病院からの帰り</em>はデマンド交通を<i class="pt-br"></i><em>予約しづらい</em></h2>
      <div class="body phs">
        <div class="ph is-scene" data-ph="1">
          <figure class="fig f-wait rise2" style="--d:0">${IMG("waiting-room", "待合室で診察を待つ人")}
            ${BUB("診察がいつ終わるか<br>わからない…", "b", "left:30%;bottom:88%", 1)}</figure>
          <div class="d-arw rise2" style="--d:2.2">${I("arrow-right-bold")}</div>
          <figure class="fig f-miss rise2" style="--d:2.8">${IMG("missed-bus", "走り去るデマンドバスを追いかける人")}
            ${BUB("診察が長引いて<br>予約の時間に<br>間に合わなかった…", "l", "left:62%;top:50%", 3.8)}</figure>
        </div>
        <div class="ph recs" data-ph="2">
          <div class="rec rise2" style="--d:0"><div class="who"><b>論文</b><span>長野県伊那市「ぐるっとタクシー」の利用実態の分析（交通工学研究発表会、2023年）</span></div>
            <q>病院からの帰りは<mark>別手段の移動をしている人が多い</mark></q></div>
          <div class="rec rise2" style="--d:.9"><div class="who"><b>長野県 辰野町</b><span>地域公共交通協議会 幹事会（2023年9月）</span></div>
            <q>病院などの<mark>帰りの時間が分からない時は、帰りの予約が難しい</mark></q></div>
          <div class="rec rise2" style="--d:1.8"><div class="who"><b>三重県 川越町</b><span>地域公共交通会議（2024年2月）・委員の発言</span></div>
            <q>行きは予約できて良いが、病院の場合、<mark>帰りの時間がわからないので、<span class="nw">結局、帰りは歩いて</span></mark>、ふれあいバスを利用したと聞いた。</q></div>
        </div>
      </div></section>`;
  }
  function slIdea() {
    const B = (html, t, at, d) => BUB(html, t, at, d).replace("rise2", "rise");
    return `<section class="slide" data-id="idea">
      ${kick(4, "課題解決のアイディア")}
      <h2>帰りの便は<em>余裕をもって予約</em><span class="h-gap"></span><i class="pt-br"></i>空いた時間の<em>寄り道</em>を提案する</h2>
      <div class="body idea">
        <figure class="fig f-me rise" style="--d:0">${IMG("idea-phone", "スマホでバスを予約する人")}
          ${B("診察は11時に<br>終わる見込み<br>だけど…", "r", "right:84%;top:4%", .8)}
          ${B("バスは12時に<br>予約して、<br>空いた時間は<br>買い物しよう", "r", "right:84%;top:50%", 1.8)}</figure>
        <div class="br br1">
          <div class="br-lb rise" style="--d:3.2"><span>予定通り<br>終わったら</span>${I("arrow-right-bold")}</div>
          <figure class="fig f-shop rise" style="--d:3.6">${IMG("shopping", "スーパーで買い物をする人")}
            ${B("買い物をして<br>帰ろう♪", "r", "right:86%;top:4%", 4.2)}</figure>
        </div>
        <div class="br br2">
          <div class="br-lb rise" style="--d:5.4"><span>診察が<br>長引いたら</span>${I("arrow-right-bold")}</div>
          <figure class="fig f-back rise" style="--d:5.8">${IMG("walk-to-stop", "病院からバス停へ歩く人")}
            ${B("買い物はまた<br>今度にして<br>まっすぐ帰ろう", "b", "left:52%;bottom:72%", 6.4)}</figure>
        </div>
      </div></section>`;
  }
  function slData() {
    const n = S.med.list.filter((h) => h.g === G).length;
    const card = (ic, col, name, src, use, d, cls = "") => `<div class="dc ${cls} rise" style="--d:${d}">
        <span class="d-dot" style="background:${col}">${I(ic)}</span><b>${name}</b><span class="src">${src}</span><div class="use">${use}</div></div>`;
    return `<section class="slide" data-id="data">
      ${kick(5, "利用しているオープンデータ")}
      <div class="body data">
        ${card("van-passenger", "var(--brand)", "デマンド交通の利用実績", "かわまる 運行情報・乗降実績（埼玉県川越市）<br>公共交通オープンデータセンター", `リアルタイム予約状況の代わりに使う<ol><li><b>その日に実際に乗った人の予約</b>を、配車の計算で受け付け直す</li><li>車の動きを再現し、そこへ<b>帰りの予約</b>を差し込む</li><li>取れる便と、そのあいだの<b>寄り道</b>を探す</li></ol>`, 0, "main")}
        ${card("hospital-building", "#e03131", "病院・診療所", "医療情報ネット（厚生労働省）", `場所・外来受付の時間・休診日（地区2 の ${n} か所）`, .6)}
        ${card("coffee", "var(--rest)", "寄り道の場所", "OpenStreetMap・Overture Maps・All The Places", "カフェ・スーパー・公園など 1,812 か所と営業時間", 1)}
        ${card("map-marker-path", "#5c6670", "道と地図", "OpenStreetMap・OpenFreeMap", "歩く道・車の道と、背景の地図", 1.4)}
        ${card("layers-outline", "var(--sit)", "地区のエリア", "国勢調査 2020 小地域境界（e-Stat）", "かわまるの地区の範囲", 1.8)}
      </div></section>`;
  }
  function slEnd() {
    return `<section class="slide title closing" data-id="end">
      <h1 class="d-ttl rise" style="--d:0">${TITLE}</h1>
      <div class="d-tag rise" style="--d:1">${TAG}</div>
      <div class="d-try rise" style="--d:1.6">病院や日付、時刻を変えて、<i class="pt-br"></i>ほかの帰り方も試してみてください<span>https://coins-dawn.github.io/demand-bus-detour-suggestion/</span></div>
      <div class="credit rise" style="--d:2">
        <div><b>デマンド交通</b>かわまる 運行情報・乗降実績（埼玉県川越市、提供 順風路株式会社）公共交通オープンデータセンター、CC BY 4.0</div>
        <div><b>病院・診療所</b>医療情報ネット（厚生労働省）公共データ利用規約 第1.0版</div>
        <div><b>地区のエリア</b>国勢調査 2020 小地域境界（e-Stat、総務省統計局）を加工</div>
        <div><b>寄り道の場所</b>© OpenStreetMap contributors（ODbL）、Overture Maps Foundation（Meta・Foursquare・Microsoft ほか）、All The Places（CC0）</div>
        <div><b>道路・地図</b>© OpenStreetMap contributors（ODbL）、OpenFreeMap（© OpenMapTiles）</div></div></section>`;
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
  function showSlide(id, ph = 1) {
    wrap.classList.add("on");
    fitStage();
    const next = stage.querySelector(`.slide[data-id="${id}"]`);
    // 中身の切り替え（.ph）。外したほうの中身は、次に出すときに頭から浮かび上がる
    if (next) for (const p of next.querySelectorAll(".ph")) p.classList.toggle("cur", p.dataset.ph === String(ph));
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
  // pc: PC だけの段、phone: スマホだけの段
  const ALL = [
    // 表紙と 5 つのスライドは、下の帯に文章を出さない（スライドと字幕の両方を読ませない）。帯は下に隠れる。
    // ph: 同じスライドの中身の切り替え（見出しはそのまま、下の中身だけ替わる）
    { chap: "はじめに", ms: 5000, slide: "title", prep: toForm, quiet: true },
    { chap: "概要", ms: 14000, slide: "ov", prep: toForm, quiet: true },
    { chap: "背景", ms: 8000, slide: "bg", ph: 1, prep: toForm, quiet: true },
    { chap: "背景", ms: 8000, slide: "bg", ph: 2, prep: toForm, quiet: true },
    { chap: "課題", ms: 8000, slide: "issue", ph: 1, prep: toForm, quiet: true },
    { chap: "課題", ms: 10000, slide: "issue", ph: 2, prep: toForm, quiet: true },
    { chap: "アイディア", ms: 12000, slide: "idea", prep: toForm, quiet: true },
    { chap: "データ", ms: 9000, slide: "data", prep: toForm, quiet: true },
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
    if (st.slide) showSlide(st.slide, st.ph); else { hideSlides(); }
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
        // 見出し・吹き出しは Zen Maru Gothic、本文は同じ系統の Zen Kaku Gothic New
        const css = await (await fetch("https://fonts.googleapis.com/css2?family=Zen+Maru+Gothic:wght@700;900&family=Zen+Kaku+Gothic+New:wght@500;700;900&display=swap")).text();
        const st = document.createElement("style"); st.id = "zmg-demo";
        st.textContent = css.replace(/font-family:\s*'Zen Maru Gothic'/g, "font-family: 'ZMG Demo'").replace(/font-family:\s*'Zen Kaku Gothic New'/g, "font-family: 'ZKG Demo'");
        document.head.appendChild(st);
      } catch (e) { /* 読めなければ丸ゴシックの代わりの字で */ }
    }
    const txt = stage.textContent.slice(0, 3000);
    await Promise.race([Promise.all(["700 40px 'ZMG Demo'", "900 40px 'ZMG Demo'", "500 20px 'ZKG Demo'", "700 20px 'ZKG Demo'"].map((f) => document.fonts.load(f, txt))), wait(3000)]).catch(() => {});
  }
  async function start() {
    if (D.on || !window.READY) return;
    const btn = $("demo-btn"); btn.disabled = true;
    PHONE = phoneNow();
    STEPS = stepsFor(PHONE); TOTAL = STEPS.reduce((a, s) => a + s.ms, 0);
    stage.classList.toggle("pt", PHONE);
    document.body.classList.toggle("demo-phone", PHONE);
    await toForm();
    stage.innerHTML = slTitle() + slOverview() + slBg() + slIssue() + slIdea() + slData() + slEnd(); stage.appendChild(ring);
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
