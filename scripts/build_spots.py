#!/usr/bin/env python3
"""寄り道の場所を Overture Maps と All The Places で足す → web/data/kawagoe.json の spots

    python3 scripts/build_spots.py     （build_data.py --geom のあと、build_walk.py の前に）

- OSM の場所（build_data.py が入れたもの）は並びを変えずに先頭に残し、OSM に無いものを後ろに足す（"src": "ov" / "atp"）。
- 営業時間が空の場所は、All The Places の営業時間で埋める（"hsrc": "atp"）。
- 人の目で直したもの（名前の違い・閉店）は scripts/spots_fix.json に書く。
- 何度流しても同じ結果になる（足したもの・埋めた営業時間は、はじめに外してから作り直す）。

入力（無ければ取ってきて、キャッシュに置く）
- Overture Maps places（OVERTURE_RELEASE、既定 2026-12-16.0）… OVERTURE_DIR（既定 /var/tmp/overture）
- All The Places の日本の店（ATP_RUN、既定はいちばん新しい回）… ATP_DIR（既定 /var/tmp/atp）
"""
import collections
import concurrent.futures as cf
import io
import json
import math
import os
import re
import struct
import sys
import unicodedata
import urllib.request
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "web", "data")
OV_REL = os.environ.get("OVERTURE_RELEASE", "2026-12-16.0")
OV_DIR = os.environ.get("OVERTURE_DIR", "/var/tmp/overture")
ATP_DIR = os.environ.get("ATP_DIR", "/var/tmp/atp")
ATP_RUN = os.environ.get("ATP_RUN", "")
SPOT_R = 600       # 病院・乗り場からこの距離［m］以内の場所を拾う（build_data.py と同じ）
MIN_CONF = 0.5     # Overture の確からしさがこれ未満のものは使わない
MOVE_M = 150       # Overture の点が住所（位置参照情報）からこれより離れていたら、住所の点に置き直す

KIND = {  # 種類 → (表示名, まとまり)。build_data.py の KINDS と同じ
    "cafe": ("カフェ", "rest"), "fast_food": ("ファストフード", "rest"), "restaurant": ("飲食店", "rest"),
    "supermarket": ("スーパー", "errand"), "books": ("本屋", "errand"), "drug": ("ドラッグストア・薬局", "errand"),
    "post": ("郵便局", "errand"), "bank": ("銀行", "errand"), "bakery": ("パン屋", "errand"),
    "convenience": ("コンビニ", "errand"), "library": ("図書館", "sit"), "community": ("公民館・市民センター", "sit"),
    "park": ("公園", "sit"), "bench": ("ベンチ", "sit"),
}
# 同じ店を別の種類で持っていることがある（寿司屋が飲食店とファストフードなど）。重なりはこのまとまりの中で見る
FAMILY = {"cafe": "food", "fast_food": "food", "restaurant": "food", "bakery": "food",
          "supermarket": "shop", "convenience": "shop"}

# Overture の分類 → 種類
OV_KIND = {
    "cafe": "cafe", "coffee_shop": "cafe", "tea_room": "cafe",
    "bakery": "bakery",
    "fast_food_restaurant": "fast_food", "burger_restaurant": "fast_food", "pizza_restaurant": "fast_food",
    "chicken_restaurant": "fast_food", "donut_shop": "fast_food",
    "grocery_store": "supermarket", "supermarket": "supermarket", "warehouse_club_store": "supermarket",
    "convenience_store": "convenience", "pharmacy": "drug", "drugstore": "drug", "post_office": "post",
    "bank": "bank", "bank_or_credit_union": "bank", "bookstore": "books", "library": "library",
    "community_center": "community", "park": "park",
}
# 名前に要る言葉（Overture は分類のずれが多い。卸の業者が「スーパー」、塗装店が「薬局」など）
NEED = {
    "supermarket": r"スーパー|ヤオコー|ベルク|マミーマート|いなげや|ライフ|エコス|たいらや|コープ|生協|生鮮|ビッグ・?エー|Big-?A|ジェーソン|"
                   r"ロヂャース|マルエツ|サミット|ベイシア|イオン|まいばすけっと|ヨーク|西友|東武ストア|ベニバナ|ロピア|オーケー|"
                   r"ダイエー|マルヤ|与野フード|ヤマイチ|コストコ|ドン・?キホーテ|業務|ツルカメ|ジャパンミート|マックスバリュ",
    "drug": r"薬|ドラッグ|ウエルシア|Welcia|セイムス|マツモトキヨシ|スギ|ツルハ|クリエイト|コスモス|サンドラッグ|ココカラ|トモズ|ウェルパーク|カワチ",
    "post": r"郵便局",
    "bank": r"銀行|信用金庫|信金|農業協同組合|JA|ゆうちょ",
    "library": r"図書館",
    "community": r"公民館|市民センター|コミュニティ|集会所|会館|ふれあい",
    "park": r"公園|広場|緑地|[Pp]ark",
}
CAFE_WORD = r"カフェ|[Cc]af[eé]|CAFE|珈琲|コーヒー|[Cc]offee|喫茶|茶房"
DROP = {  # 名前で落とすもの
    "bank": r"ATM|ＡＴＭ|出張所",
    "bakery": r"洋菓子|菓子|パティスリー|[Pp]atisserie|シャトレーゼ|不二家|ケーキ|[Cc]ake|スイーツ|[Ss]weets",
    "restaurant": r"チョコレート|ショコラ|(?<![ンー])バー(?![ガグジ])|^(?!.*(食堂|寿司|鮨|すし|丼|定食|料理)).*水産",
    "*": r"無人|販売所|ピザーラ|PIZZA-?LA|ドミノ|ピザハット|銀のさら|配送|工場|倉庫|営業所|株式会社|\(株\)|（株）|有限会社|"
         r"大学|学園|専門学校|高校|教室|サークル|歌会",
}
BREAD = r"パン|ぱん|ベーカリー|[Bb]akery|ブーランジェ|[Bb]oulangerie|ブレッド|[Bb]read|乃が美"
UA = {"User-Agent": "spot-builder/1.0"}   # Python の既定の名乗りは 403 になる
JA = re.compile(r"[ぁ-んァ-ヶ一-龥]")
ALIAS = [("セブン", "seven"), ("ファミリーマート", "familymart", "ファミマ"), ("ローソン", "lawson"),
         ("ミニストップ", "ministop"), ("タリーズ", "tully"), ("ドトール", "doutor"), ("スターバックス", "starbucks"),
         ("マクドナルド", "mcdonald"), ("ウエルシア", "welcia"), ("モスバーガー", "mosburger"),
         ("ケンタッキー", "kfc", "kentucky"), ("マツモトキヨシ", "matsumotokiyoshi"), ("ヤオコー", "yaoko")]


def hav(a, b):
    R = 6371000
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dp, dl = p2 - p1, math.radians(b[1] - a[1])
    return 2 * R * math.asin(math.sqrt(math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2))


def norm(s):
    s = unicodedata.normalize("NFKC", s or "").lower()
    s = re.sub(r"[\s・\-‐－―_()（）「」『』'’.,!！]", "", s)
    for g in ALIAS:
        for a in g[1:]:
            s = s.replace(a, g[0])
    return s


def addr_key(a):
    """「むさし野10-8」「〒350-1170 埼玉県川越市むさし野１０−８」→ むさし野|10-8（ローマ字の住所は None）"""
    a = unicodedata.normalize("NFKC", a or "")
    a = re.sub(r"〒?\d{3}-\d{4}|日本|埼玉県|川越市|ふじみ野市|富士見市|大字|\s", "", a)
    a = re.sub(r"丁目|番地?|号", "-", a).replace("−", "-").replace("ー", "-")
    m = re.match(r"([ぁ-んァ-ヶ一-龥ケヶ]+)(\d+(?:-\d+)*)", a)
    return f"{m.group(1)}|{m.group(2).strip('-')}" if m else None


def clean_name(n):
    n = n.strip()
    if len(n) > 15:   # 「大穀（うなぎ・懐石・蕎麦…）埼玉県内に１０店舗…」のような説明つきの名前を切る
        n = re.split(r"[（(]", n)[0].strip() or n
    return n


def similar(a, b):
    a, b = norm(a), norm(b)
    if not a or not b:
        return True          # 名前の無い場所は、近ければ同じとみなす
    return a[:3] == b[:3] or (len(a) >= 2 and a in b) or (len(b) >= 2 and b in a)


def same(u, s, d):
    """u と s（d m 離れている）は同じ場所か"""
    fu, fs = FAMILY.get(u["kind"], u["kind"]), FAMILY.get(s["kind"], s["kind"])
    if fu != fs:
        return False
    if u["kind"] == "park" and s["kind"] == "park":     # 公園は広いので、OSM の面の中心と点が離れる
        return d < 60 or (d < 250 and similar(u["name"], s["name"]))
    return (u["kind"] == s["kind"] and d < 30) or (d < 80 and similar(u["name"], s["name"]))


# ---------------------------------------------------------------- 住所 → 位置（街区レベル位置参照情報、川越市）
ISJ_ZIP = os.environ.get("ISJ_ZIP", "/var/tmp/isj/11201-24.0a.zip")
ISJ_URL = "https://nlftp.mlit.go.jp/isj/dls/data/24.0a/11201-24.0a.zip"
KAN = "〇一二三四五六七八九"


def kan(n):
    n = int(n)
    return KAN[n] if n < 10 else ("十" if n == 10 else "十" + KAN[n - 10] if n < 20 else None)


def isj_table():
    """(大字・丁目名, 街区符号・地番) → 代表点 (lat, lon)"""
    import csv
    if not os.path.exists(ISJ_ZIP):
        os.makedirs(os.path.dirname(ISJ_ZIP), exist_ok=True)
        urllib.request.urlretrieve(ISJ_URL, ISJ_ZIP)
    z = zipfile.ZipFile(ISJ_ZIP)
    name = next(n for n in z.namelist() if n.endswith(".csv"))
    t = {}
    for r in csv.DictReader(io.TextIOWrapper(z.open(name), encoding="cp932")):
        if r["代表フラグ"] == "1" and r["更新前履歴フラグ"] != "1":
            t[(r["大字・丁目名"], r["街区符号・地番"])] = (float(r["緯度"]), float(r["経度"]))
    return t


def geocode(T, a):
    """川越市の住所 → 街区（住居表示）か地番の代表点。読めなければ None"""
    a = unicodedata.normalize("NFKC", a or "")
    if re.search(r"ふじみ野市|富士見市|坂戸市|鶴ヶ島市|狭山市|日高市|川島町|さいたま市", a):
        return None
    k = addr_key(a)
    if not k:
        return None
    town, nums = k.split("|")
    nums = nums.split("-")
    if len(nums) >= 2 and kan(nums[0]):
        p = T.get((f"{town}{kan(nums[0])}丁目", nums[1]))
        if p:
            return p
    return T.get((f"大字{town}", nums[0])) or T.get((town, nums[0]))


# ---------------------------------------------------------------- 入力
def overture(bb):
    path = os.path.join(OV_DIR, f"places-{OV_REL}-kawagoe.parquet")
    if not os.path.exists(path):
        import duckdb
        os.makedirs(OV_DIR, exist_ok=True)
        c = duckdb.connect()
        c.sql("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
        src = f"s3://overturemaps-us-west-2/release/{OV_REL}/theme=places/type=place/*"
        c.sql(f"""COPY (SELECT id, names.primary AS name, taxonomy.primary AS cat, confidence, operating_status,
              addresses[1].freeform AS addr, list_transform(sources, s -> s.dataset) AS src,
              (bbox.xmin + bbox.xmax) / 2 AS lon, (bbox.ymin + bbox.ymax) / 2 AS lat
              FROM read_parquet('{src}')
              WHERE bbox.xmin BETWEEN {bb[0]} AND {bb[2]} AND bbox.ymin BETWEEN {bb[1]} AND {bb[3]})
              TO '{path}' (FORMAT parquet)""")
    import duckdb
    c = duckdb.connect()
    cur = c.execute(f"SELECT * FROM '{path}'")
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, r)) for r in cur.fetchall()]


class Remote(io.RawIOBase):
    """HTTP の Range で読むファイル（zip の目次だけ読むため）"""
    def __init__(self, url):
        self.url, self.p = url, 0
        r = urllib.request.urlopen(urllib.request.Request(url, method="HEAD", headers=UA), timeout=60)
        self.n = int(r.headers["Content-Length"])
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.p
    def seek(self, o, w=0):
        self.p = {0: o, 1: self.p + o, 2: self.n + o}[w]
        return self.p
    def get(self, a, b):
        req = urllib.request.Request(self.url, headers={"Range": f"bytes={a}-{b}", **UA})
        return urllib.request.urlopen(req, timeout=300).read()
    def read(self, k=-1):
        if k is None or k < 0:
            k = self.n - self.p
        if k == 0 or self.p >= self.n:
            return b""
        r = self.get(self.p, min(self.n, self.p + k) - 1)
        self.p += len(r)
        return r


def atp(bb):
    """All The Places の日本のスパイダーのうち、範囲 bb に入る点"""
    run = ATP_RUN or json.load(urllib.request.urlopen(urllib.request.Request("https://data.alltheplaces.xyz/runs/latest.json", headers=UA), timeout=60))["run_id"]
    path = os.path.join(ATP_DIR, f"{run}-jp-kawagoe.json")
    if os.path.exists(path):
        return run, json.load(open(path))
    os.makedirs(ATP_DIR, exist_ok=True)
    f = Remote(f"https://alltheplaces-data.openaddresses.io/runs/{run}/output.zip")
    infos = [i for i in zipfile.ZipFile(f).infolist() if i.filename.endswith("_jp.geojson")]

    def one(i):
        a = i.header_offset
        raw = f.get(a, a + 30 + len(i.filename.encode()) + 1024 + i.compress_size)
        n, m = struct.unpack("<HH", raw[26:30])
        data = raw[30 + n + m:30 + n + m + i.compress_size]
        try:
            feats = json.loads(__import__("zlib").decompress(data, -15) if i.compress_type == 8 else data).get("features", [])
        except ValueError:
            return []
        out = []
        sp = os.path.basename(i.filename)[:-8]
        for ft in feats:
            g = ft.get("geometry") or {}
            if g.get("type") != "Point":
                continue
            x, y = g["coordinates"][:2]
            if bb[0] <= x <= bb[2] and bb[1] <= y <= bb[3]:
                p = ft["properties"]
                out.append({"spider": sp, "lon": x, "lat": y, "name": p.get("name") or p.get("brand") or "",
                            "hours": p.get("opening_hours") or "", "shop": p.get("shop"), "amenity": p.get("amenity")})
        return out

    pts = []
    with cf.ThreadPoolExecutor(8) as ex:
        for o in ex.map(one, infos):
            pts += o
    json.dump(pts, open(path, "w"), ensure_ascii=False)
    return run, pts


def atp_kind(t):
    a, s = t.get("amenity"), t.get("shop")
    return {"cafe": "cafe", "fast_food": "fast_food", "restaurant": "restaurant", "pharmacy": "drug",
            "post_office": "post", "bank": "bank", "library": "library", "community_centre": "community"}.get(a) or \
        {"supermarket": "supermarket", "department_store": "supermarket", "mall": "supermarket", "books": "books",
         "chemist": "drug", "bakery": "bakery", "convenience": "convenience"}.get(s)


# ---------------------------------------------------------------- 本体
def ov_kind(r):
    k = OV_KIND.get(r["cat"] or "")
    cat, n = r["cat"] or "", r["name"] or ""
    if not k and (cat.endswith("_restaurant") or cat in ("restaurant", "diner", "cafeteria")):
        k = "restaurant"
    if not k or not n or (r["confidence"] is not None and r["confidence"] < MIN_CONF):
        return None
    if r["operating_status"] and r["operating_status"] != "open":
        return None
    if set(r["src"]) - {"Overture"} <= {"Microsoft"}:   # Microsoft だけの出どころは分類のずれが多い
        return None
    if cat == "tea_room" and not re.search(CAFE_WORD, n):
        return None
    return k if name_ok(k, n) else None


def name_ok(k, n):
    if k in NEED and not re.search(NEED[k], n):
        return False
    if k == "bakery":
        return not (re.search(DROP["bakery"], n) and not re.search(BREAD, n)) and not re.search(DROP["*"], n)
    return not (k in DROP and re.search(DROP[k], n)) and not re.search(DROP["*"], n)


def main():
    path = os.path.join(OUT, "kawagoe.json")
    d = json.load(open(path))
    base = [s for s in d["spots"] if not s.get("src")]
    for s in base:
        if s.pop("hsrc", None):
            s["hours"] = ""
    med = json.load(open(os.path.join(OUT, "med.json")))["list"]
    anchors = [(x["lat"], x["lon"]) for x in med]
    rp = os.path.join(ROOT, "work", "rail.json")
    if os.path.exists(rp):
        anchors += [(d["stops"][x["stop"]]["lat"], d["stops"][x["stop"]]["lon"])
                    for x in json.load(open(rp))["stations"] if x.get("stop")]
    pad = 0.01
    bb = (min(a[1] for a in anchors) - pad, min(a[0] for a in anchors) - pad,
          max(a[1] for a in anchors) + pad, max(a[0] for a in anchors) + pad)
    near = lambda la, lo: min(hav((la, lo), a) for a in anchors) <= SPOT_R
    fix = json.load(open(os.path.join(HERE, "spots_fix.json")))

    # Overture: 日本語の名前・確からしさの高いものを先に見て、重なりを落とす
    rows = [r for r in overture(bb) if near(r["lat"], r["lon"])]
    rows.sort(key=lambda r: (not JA.search(r["name"] or ""), -(r["confidence"] or 0)))
    added, why, moved = [], collections.Counter(), 0
    T = isj_table()
    for r in rows:
        k = ov_kind(r)
        if not k:
            continue
        cat = r["cat"] or ""
        s = {"kind": k, "label": KIND[k][0], "group": KIND[k][1], "name": clean_name(r["name"]),
             "lat": round(r["lat"], 6), "lon": round(r["lon"], 6), "hours": "",
             "cuisine": cat[:-len("_restaurant")] if cat.endswith("_restaurant") else "", "src": "ov"}
        s["_a"] = addr_key(r["addr"])
        g = geocode(T, r["addr"])
        if g and hav(g, (s["lat"], s["lon"])) > MOVE_M:   # 点が住所から離れている → 住所の点に置き直す
            s["lat"], s["lon"] = round(g[0], 6), round(g[1], 6)
            moved += 1
        hit = next((u for u in base + added if same(u, s, hav((u["lat"], u["lon"]), (s["lat"], s["lon"])))
                    or (s["_a"] and u.get("_a") == s["_a"] and FAMILY.get(u["kind"], u["kind"]) == FAMILY.get(k, k)
                        and similar(u["name"], s["name"]))), None)
        if hit:
            why["OSM と重なる" if hit in base else "Overture の中で重なる"] += 1
            continue
        added.append(s)

    # All The Places: 営業時間を埋め、どこにも無い店は足す
    run, pts = atp(bb)
    filled = 0
    for p in pts:
        k = atp_kind(p)
        if not k or not p["name"] or not name_ok(k, p["name"]) or not near(p["lat"], p["lon"]):
            continue
        s = {"kind": k, "label": KIND[k][0], "group": KIND[k][1], "name": p["name"],
             "lat": round(p["lat"], 6), "lon": round(p["lon"], 6), "hours": p["hours"], "cuisine": "", "src": "atp"}
        hit = min(((hav((u["lat"], u["lon"]), (s["lat"], s["lon"])), i, u) for i, u in enumerate(base + added)
                   if same(u, s, hav((u["lat"], u["lon"]), (s["lat"], s["lon"])))), default=None)
        if hit:
            u = hit[2]
            if p["hours"] and not u["hours"]:
                u["hours"], u["hsrc"] = p["hours"], "atp"
                filled += 1
        else:
            added.append(s)

    # 人の目で直したもの
    spots = base + added
    for f in fix["rename"]:
        hit = [s for s in spots if s["name"] == f["from"] and hav((s["lat"], s["lon"]), f["at"]) < 100]
        if not hit:
            print("直す相手が見つからない:", f["from"], file=sys.stderr)
        for s in hit:
            s["name"] = f["to"]
    for f in fix["drop"]:
        n0 = len(spots)
        spots = [s for s in spots if not (s["name"] == f["name"] and hav((s["lat"], s["lon"]), f["at"]) < 100)]
        if len(spots) == n0:
            print("外す相手が見つからない:", f["name"], file=sys.stderr)

    for s in spots:
        s.pop("_a", None)
    d["spots"] = spots
    d["spots_src"] = {"overture": OV_REL, "atp": run}
    json.dump(d, open(path, "w"), ensure_ascii=False, separators=(",", ":"))
    c0 = collections.Counter(s["kind"] for s in base)
    c1 = collections.Counter(s["kind"] for s in spots if s.get("src"))
    print(f"OSM {len(base)} + 足した {len(spots) - len(base)}（Overture {sum(1 for s in spots if s.get('src') == 'ov')}・"
          f"All The Places {sum(1 for s in spots if s.get('src') == 'atp')}）、営業時間を埋めた {filled}")
    print("落とした重なり", dict(why), f"住所の点に置き直した {moved}")
    for k in KIND:
        if c0[k] or c1[k]:
            print(f"  {KIND[k][0]}: {c0[k]} + {c1[k]}")


if __name__ == "__main__":
    main()
