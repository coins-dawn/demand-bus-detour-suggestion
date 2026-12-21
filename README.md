# tsuin-demand

静的サイト（HTML + JavaScript）で、サーバーの処理はありません。

## 動かし方

```sh
# 1. データを作る（../data-exploration にデマンド交通データ・OSRM の所要時間表・医療情報ネットがある前提）
python3.9 scripts/build_data.py            # web/data/kawagoe.json（はじめの 1 回。地区の範囲を作る）
python3 scripts/build_area.py              # web/data/area.json（地区 1〜3 と市中心部のエリア。e-Stat の小地域境界が要る）
python3 scripts/build_rail.py              # work/rail.json（駅。ODPT_CHALLENGE_TOKEN が要る。画面では使わない）
python3 scripts/build_med.py               # web/data/med.json（病院・診療所。OSRM の徒歩が要る）
python3.9 scripts/build_data.py --geom     # もう一度: 場所の抽出と停留所間の道路の形（OSRM が要る）
python3 scripts/build_spots.py             # kawagoe.json の寄り道の場所に Overture Maps・All The Places を足す（duckdb が要る）
python3 scripts/build_walk.py              # web/data/walk.json（歩く道の形と道のり。OSRM の徒歩が要る）
python3 scripts/build_door.py              # web/data/door_<地区>.json（バス停と病院のあいだの道。OSRM の車と徒歩が要る）

# 2. 配信して開く
python3 scripts/serve.py                     # http://localhost:8004/（ポートは引数で変えられる）
```

### 入力データの用意

- デマンド交通データ: `../data-exploration/scripts/demand_fetch.py`
- 車の所要時間表（`osrm_table.npz`）: `../data-exploration/scripts/osrm_matrix.py`
- OSRM のグラフ: `../data-exploration/scripts/osrm_build.py kawagoe`（`/var/tmp/osrm` に作る）
- 道路の形を取るときは OSRM を立てておく:
  `docker run -d --rm -p 5055:5000 -v /var/tmp/osrm:/data osrm/osrm-backend osrm-routed --algorithm mld /data/kawagoe.osrm`
- 歩く道を取るときは OSRM の徒歩のグラフを作って立てておく:
  ```sh
  docker run --rm -v /var/tmp/osrm-foot:/data osrm/osrm-backend osrm-extract -p /opt/foot.lua /data/kawagoe.osm.pbf
  docker run --rm -v /var/tmp/osrm-foot:/data osrm/osrm-backend osrm-partition /data/kawagoe.osrm
  docker run --rm -v /var/tmp/osrm-foot:/data osrm/osrm-backend osrm-customize /data/kawagoe.osrm
  docker run -d --rm -p 5056:5000 -v /var/tmp/osrm-foot:/data osrm/osrm-backend osrm-routed --algorithm mld /data/kawagoe.osrm
  ```
- 寄り道の場所を足すデータ（`build_spots.py` が取ってきてキャッシュする）:
  Overture Maps places（`/var/tmp/overture`、リリースは `OVERTURE_RELEASE`）、
  All The Places の日本の店（`/var/tmp/atp`）、街区レベル位置参照情報 川越市（`/var/tmp/isj/11201-24.0a.zip`）。
  人の目で直した名前・外した場所は `scripts/spots_fix.json`
- 医療情報ネット: 厚生労働省のページから 2026-06-01 時点の `01-1`・`01-2`・`02-1`・`02-2` を取り、
  `../data-exploration/data/iryo/20260601/` に展開する（`MED_DIR` で変えられる）
- 鉄道の線の形（OSM）:
  ```sh
  osmium tags-filter -O -o rail.pbf kawagoe.osm.pbf w/railway=rail r/route=train
  osmium export -O -f geojsonseq -o /var/tmp/osm-rail/rail.geojsonseq rail.pbf
  ```
- 周辺の場所（OSM）:
  ```sh
  osmium tags-filter -O -o kawagoe_spots.pbf kawagoe.osm.pbf \
    nwr/amenity=cafe,fast_food,restaurant,library,community_centre,bench,pharmacy,post_office,bank \
    nwr/shop=supermarket,books,convenience,department_store,mall,chemist,bakery nwr/leisure=park
  osmium export -O -f geojsonseq -o kawagoe_spots.geojsonseq kawagoe_spots.pbf
  ```

## 公開

`.github/workflows/pages.yml` が main への push で `web/` を GitHub Pages に出す（Settings → Pages → Source を「GitHub Actions」にしておく）。

## 作り

- `web/engine.js` … 配車の計算（車 1 台・挿入法）。ブラウザでも Node でも動く
- `web/planner.js` … デマンドバスの便をさがす部品
- `web/trip.js` … 経路の候補を作る
- `web/app.js` … 画面と地図（MapLibre GL JS ＋ OpenFreeMap）
- `web/about.html` … このサービスについて（出典・ライセンスの表示）
- `scripts/build_data.py` … 画面が読むデータを作る
- `scripts/build_rail.py` … 鉄道の駅を作る（データを作るときだけ使う。画面では使わない）
- `scripts/build_area.py` … 地区のエリアを作る
- `scripts/build_med.py` … 病院・診療所を作る
- `scripts/build_spots.py` … 寄り道の場所を Overture Maps・All The Places で足す
- `scripts/build_walk.py` … 歩く道の形と道のりを作る
- `scripts/build_door.py` … バス停と病院のあいだの道を作る
- `scripts/shot.py` … 画面を撮る（Playwright）
- `tests/` … `node tests/replay.test.js`、`node tests/trip.test.js`

## データの出典・ライセンス

- デマンド交通データ（GTFS-Flex・需要情報）: 公共交通オープンデータセンター、CC BY 4.0。
  事業者・提供元は画面の下に表示している
- 病院・診療所: 厚生労働省「医療情報ネット」オープンデータ（2026-06-01 時点）、公共データ利用規約（第1.0版）
- 地区のエリア: 総務省統計局「国勢調査 2020 小地域（町丁・字等）境界データ」（e-Stat 統計GIS）を加工
- 周辺の場所・道路: © OpenStreetMap contributors（ODbL）
- 周辺の場所（OpenStreetMap に無いもの）: Overture Maps Foundation places（2026-12-16.0）を加工。
  Meta・Uberall（CDLA Permissive 2.0）、Foursquare（Apache 2.0、Copyright 2024 Foursquare Labs, Inc.）、AllThePlaces（CC0 1.0）
- チェーン店の営業時間: All The Places（CC0 1.0）
- 住所の位置: 国土交通省「街区レベル位置参照情報」（2025年版、11201-24.0a.zip）を加工
- 背景地図: OpenFreeMap（© OpenMapTiles、© OpenStreetMap contributors）
- アイコン: Material Design Icons（Iconify 経由、Apache License 2.0）

`web/data/` は上のデータから作った派生データで、GitHub Pages で配るために git に入れている。
鉄道のデータ（`work/rail.json`、チャレンジ限定ライセンス）は、データを作るときに駅の位置を使うだけで、git にも画面にも入れていない。
