# MarketLab ローカル配信

MarketLab ディレクトリを作業場所にする。同梱ライブラリの利用時は PowerShell で先に `$env:PYTHONPATH = (Resolve-Path -LiteralPath .\runtime).Path` を実行する。動作確認には Python 3.14 と DuckDB 2.0.1、NumPy 2.5.5、FastAPI 0.168.0、Uvicorn 0.56.0 を使用した。

```powershell
uv run --python 3.14 --with-requirements requirements.txt python -m server --port 8741 --open
uv run --python 3.14 --with-requirements requirements.txt python -m server --export snapshot.json
uv run --python 3.14 --with-requirements requirements.txt python -m unittest discover -s server -t .
```

1 行目は 127.0.0.1 のみに待ち受け、ブラウザーを開く。終了は実行ウィンドウで Ctrl+C。2 行目はサーバーを開始せず、原版の固定データを単一ファイルへ出力する。3 行目は初期 DB と模擬応答を使った検証用。SECへの問い合わせは行わない。

## 日常の更新

起動・配信元・保留基準・復元については [運用手順](../OPERATIONS.md) を参照。

- Windows では `Start.cmd --maintain` でブラウザーなしの定期実行が可能。実行中のサーバーがある場合はフォルダーの一致を確認してから処理を委譲する。サーバー開始時にはDBを点検し、破損時は整合性と読み込みの検査に通過した復元点を利用する。
- `POST /api/import?kind=quotes` などでUTF-8のCSVを送る。対象は directory、quotes、earnings、estimates、caps（参考時価総額の手動補充）で、X-MarketAtlas は import。GET /api/template?kind=quotes でひな形、GET /api/history?ticker=AAPL で保存した日足・決算・予想・月別指標を返す。価格の一括取得・検査・保存は operations に集約した。GET /api/quotes は照会のみ。
- 名簿のオンライン更新時には ECB・BIS の為替と、時価総額のない銘柄の Stock Analysis 公開値も補充する。`comparison.py` が追加した決算の金額は `comparison` に、株数照合が保留中の参考時価総額は `referenceCap` に根拠を記録する。[補完の条件](../OPERATIONS.md#決算と時価総額の補完)
- `POST /api/settings` で atlas.v1. の設定差分を保存。X-MarketAtlas は settings。サーバーの設定は新しいタブのデータ読込時に反映される。バックアップの運用試験は server/test_resilience.py と tests/operations.mjs を参照。

- `GET /api/operations` は一括処理の進捗、結果、更新目安、保存世代を返す。`POST /api/operations?action=all` は名簿、株価、決算、予想を順に実行する。`due` は期限が来たものだけを実行する。個別処理と `stop` にも対応する。
- `POST /api/valuation` は表示価格を受け取り、同じ名簿・決算の組み合わせについて株数と日付を検証し、倍率、同業評価、主成分を再計算する。名簿を指定する `X-MarketAtlas-Revision` が古いときは株価・予想取得と決算反映を拒否する。
- `POST /api/backups` の `auto`、`manual`、`restore` は保存済みの更新分とブラウザー設定を扱う。`GET /api/original` は原版を返す。更新は SQLite に記録し、原版 DuckDB は読み取り専用で扱う。
- 更新操作には対応する `X-MarketAtlas` ヘッダーが必要。`pnpm run test:operations` は一時ファイルで運用画面、復元、原版への切替を検証する。

## SEC更新

- `GET /api/earnings` で保存状況と進捗を取得する。`POST /api/earnings?action=start` で全件確認し、`pause` と `resume` で一時停止・再開する。更新操作には `X-MarketAtlas: earnings` ヘッダーが必要。`focus` は優先銘柄を指定する任意のパラメーター。起動時の一括更新が有効で確認期限に達した場合にも決算を照会する。
- `sec_feed.py` は data.sec.gov のみを使い、全ワーカー合計でリクエストの開始を180ミリ秒以上空ける。403・429は停止、接続障害と5xxは間隔を空けて最大3回試行する。`sec_sync.py` で発行体別に提出番号と取得済みの数値を保存する。通期と四半期の数値待ちを別々に判定し、売上高・純利益の一部しか届いていない提出は7日間再確認する。訂正報告書の一部項目のみの訂正は再確認の対象外。
- `sec_facts.py` で実際の提出日・決算期・通貨を照合し、累計の差額には同一会計基準・タグ・期首を要求する。`sec_model.py` で原版から再計算する。`GET /api/dataset` は最新の反映済み全体、`GET /api/earnings/results` は画面更新用の累積差分を返す。
- `pnpm run build` 後の `pnpm run test:earnings` は一時保存先と模擬SEC応答でWindowsのブラウザー操作を確認する。通常のSEC更新ファイルには触れない。

## 拡張された全米財務

`GET /api/dataset` の `finance` は銘柄別の数値、軸定義、標準の財務PCAを含みます。`context` は個別企業と切り離した外部統計です。`metrics` に全米財務の状況と件数を示す `finance_status` と `finance_count` を追加しました。`seed` と `pca` は旧調査用です。市場データのハッシュが一致しない場合は今回の全米財務を適用しません。[データ仕様](../financial-data.md)を確認してください。

## 入力と配信範囲

- [創業者・CEO](../leadership.md) の情報は `data/leadership.json` 、`data/leadership-review.json` と補足の `data/leadership-evidence.json` を発行体のCIKで照合し、`finance.leadership.byCik` に格納する。基準日は `finance.leadership.asOf`。比較用の3指標は書き出し時にも計算する。人物データの基礎ファイルがない構成では、この機能を省略する。

- 起動時と書き出し時は `data/market_lab.duckdb` と MarketLab の親にある同名の DB が候補。両方あれば市場データの SHA-256 に一致する全米財務を優先し、企業情報まで収録したものを選ぶ。同条件なら `data` 側を使う。どちらも一致しない場合は全米財務を取り込まない。DuckDB は読み取り専用・外部アクセス無効。接続は読み取り後に閉じる。
- サーバーはDBがないPCでも `data/market.json` で「米国上場株」を開く。「AI恩恵・1年」の採点に使う業績がDBにないときは、[調査時点の一覧](../ai-outlook.csv)から各社の期末・増収率・利益率・従業員数などをまとめて読み込む。空欄は欠測のままにし、順位は通常と同じ計算で求める。DBがある場合も、取引ネットワークの収録状況にかかわらずランキングを利用できる。
- `data/market.json` があれば補足の市場データを含める。欠けている場合は空の行集合と注記を返す。ファイル変更の反映にはサーバーの再起動または再書き出しが必要。
- `data/descriptions.json` は SBI の同一掲載一覧から取得した事業概要と、概要内の語句による推定分類。掲載行 ID と銘柄記号の両方を確認する。概要がない ETF や、ファイルが欠けている場合は空欄とする。キーワードは取引相手や用途を指す場合もあり、公式業種や主力事業の判定には使えない。原本 HTML の同一性を確認できる場合は `uv run --python 3.14.7 --with-requirements requirements.txt python tools/extract_descriptions.py 元の一覧.html` で再現できる。
- `GET /api/dataset` で企業調査・SBI 掲載情報・指標辞書・PCA・市場データを返す。空欄を数値の 0 で埋めず、元のデータ区分を維持する。SBI 掲載は購入可否の確定を意味しない。旧スコアや調査資料の全文は配信しない。
- `GET /api/health` は稼働状態、各集合の件数、使用中の DB のリポジトリ内の相対パス（`database`）、全米財務を読み込めなかった理由（`financeIssue`、正常時は `null`）を返す。ルートからは `dist` 内の配布用ファイルのみ公開する。秘密情報や元の DB は `dist` 内に入れない。

## 旧調査と市況の主成分

各列を平均順位に変換してから平均 0、母分散 1 に標準化し、特異値分解で上位 3 軸に投影する。外れ値の絶対的な大きさには影響されにくいが、大きさの差そのものは失われるため元の数値も確認する。

- 財務の `pca` は初期調査 100 社で欠損のない、売上高、売上高成長率、営業利益率、FCF マージン、ROIC、従業員当たり売上高、ネット現金の 7 項目を使う。株価、予想、旧ランキングは含めない。
- 市況の `market.pca` は米国上場株候補のうち時価総額・株価・出来高がすべて正で、騰落率が取得できた行を使う。騰落率は負数・ゼロも含める。除外行は全軸が null。対象数は `market.pca.count`。補足ファイルがない場合、対象が 4 行未満、または定数列を含む場合は `market.pca` が null になる。
- `features` は列の順序、`loadings` は特徴ごとの 3 軸の係数、`variance` は各軸の寄与率。絶対値が最大の係数を各軸で正に揃える。絞り込みでは座標を再学習しない。財務と市況の 2 空間の座標は直接比較できない。寄与率は元の順位データのばらつきを説明する割合で、将来の投資成績の予測精度は表さない。
