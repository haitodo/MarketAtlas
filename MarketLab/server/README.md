# MarketLab ローカル配信

MarketLab ディレクトリを作業場所にする。同梱ライブラリの利用時は PowerShell で先に `$env:PYTHONPATH = (Resolve-Path -LiteralPath .\runtime).Path` を実行する。動作確認には Python 3.14 と DuckDB 2.0.1、NumPy 2.5.5、FastAPI 0.168.0、Uvicorn 0.56.0 を使用した。

```powershell
py -3.14 -m server --port 8741 --open
py -3.14 -m server --export snapshot.json
py -3.14 -m unittest server.test_server -v
```

1 行目は 127.0.0.1 のみに待ち受け、ブラウザーを開く。終了は実行ウィンドウで Ctrl+C。2 行目はサーバーを開始せず、API と同じデータを単一ファイルへ出力する。3 行目は初期 DB を使った検証用。外部サイトへは接続しない。

## 拡張された全米財務

`GET /api/dataset` の `finance` は銘柄別の数値、軸定義、標準の財務PCAを含みます。`context` は個別企業と切り離した外部統計です。`metrics` に全米財務の状況と件数を示す `finance_status` と `finance_count` を追加しました。`seed` と `pca` は旧調査用です。市場データのハッシュが一致しない場合は今回の全米財務を適用しません。[データ仕様](../financial-data.md)を確認してください。

## 入力と配信範囲

- [創業者・CEO](../leadership.md) の情報は `data/leadership.json` 、`data/leadership-review.json` と補足の `data/leadership-evidence.json` を発行体のCIKで照合し、`finance.leadership.byCik` に格納する。基準日は `finance.leadership.asOf`。比較用の3指標は書き出し時にも計算する。人物データの基礎ファイルがない構成では、この機能を省略する。

- 起動時か書き出し時に `data/market_lab.duckdb` を読み取る。ない場合は MarketLab の親にある同名の DB を参照する。DuckDB は読み取り専用・外部アクセス無効。接続は読み取り後に閉じる。
- `data/market.json` があれば補足の市場データを含める。欠けている場合は空の行集合と注記を返す。ファイル変更の反映にはサーバーの再起動または再書き出しが必要。
- `data/descriptions.json` は SBI の同一掲載一覧から取得した事業概要と、概要内の語句による推定分類。掲載行 ID と銘柄記号の両方を確認する。概要がない ETF や、ファイルが欠けている場合は空欄とする。キーワードは取引相手や用途を指す場合もあり、公式業種や主力事業の判定には使えない。原本 HTML の同一性を確認できる場合は `py -3.14 tools/extract_descriptions.py 元の一覧.html` で再現できる。
- `GET /api/dataset` で企業調査・SBI 掲載情報・指標辞書・PCA・市場データを返す。空欄を数値の 0 で埋めず、元のデータ区分を維持する。SBI 掲載は購入可否の確定を意味しない。旧スコアや調査資料の全文は配信しない。
- `GET /api/health` は稼働状態と各集合の件数を返す。ルートからは `dist` 内の配布用ファイルのみ公開する。秘密情報や元の DB は `dist` 内に入れない。

## 旧調査と市況の主成分

各列を平均順位に変換してから平均 0、母分散 1 に標準化し、特異値分解で上位 3 軸に投影する。外れ値の絶対的な大きさには影響されにくいが、大きさの差そのものは失われるため元の数値も確認する。

- 財務の `pca` は初期調査 100 社で欠損のない、売上高、売上高成長率、営業利益率、FCF マージン、ROIC、従業員当たり売上高、ネット現金の 7 項目を使う。株価、予想、旧ランキングは含めない。
- 市況の `market.pca` は米国上場株候補のうち時価総額・株価・出来高がすべて正で、騰落率が取得できた行を使う。騰落率は負数・ゼロも含める。除外行は全軸が null。対象数は `market.pca.count`。補足ファイルがない場合、対象が 4 行未満、または定数列を含む場合は `market.pca` が null になる。
- `features` は列の順序、`loadings` は特徴ごとの 3 軸の係数、`variance` は各軸の寄与率。絶対値が最大の係数を各軸で正に揃える。絞り込みでは座標を再学習しない。財務と市況の 2 空間の座標は直接比較できない。寄与率は元の順位データのばらつきを説明する割合で、将来の投資成績の予測精度は表さない。
