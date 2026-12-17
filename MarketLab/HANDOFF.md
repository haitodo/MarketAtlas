# Market Atlas 引き継ぎ（2026年12月17日）

## 利用環境

**Windows 専用。使用する画面は 3840×2560 ピクセル（3:2）です。** 今後の画面設計と検証の前提は [プロジェクトの指示](../AGENTS.md) に記録しています。Windows の表示倍率によってブラウザーの表示領域は変わります。

## 手元で開く

[Start.cmd](../Start.cmd) はローカルサーバーを起動します。サーバー版は起動時にデータを読み込むため、更新前から起動していた場合は再起動します。単体の MarketAtlas.html は固定データを埋め込んだ別の配布物です。[画面の使い方](../README.md) と [銘柄ごとの決算収録状況](statement-coverage.csv) も参照してください。

## 決算履歴の補足

[決算の補足データ](data/company-statements.json.gz) をサーバーと単体HTMLで共用します。元のDBは変更しません。決算の基準日、市場名簿のハッシュ、銘柄と発行体の対応を照合します。再生成する場合は MarketLab ディレクトリで以下を実行します。通常のビルドは下の「配布用ファイル」からで十分です。

```powershell
$env:PYTHONPATH = 'runtime'
$cache = 'test-results/fill'
uv run --python 3.14 python -m server --export "$cache/base.json" --base
foreach ($source in 'sec','submissions','fdic','overview','yahoo','operating') {
    uv run --python 3.14 python -m tools.collect_statements "$cache/base.json" $cache $source
}
uv run --python 3.14 python -m tools.review_proxy_income $cache
uv run --python 3.14 python -m server --export "$cache/base-reviewed.json" --base
uv run --python 3.14 python -m tools.build_statements "$cache/base-reviewed.json" $cache
```

取得済みファイルと404の記録は再利用します。SECへの接続には SEC_USER_AGENT を設定します。403・429ではその取得元の処理を中断します。取得を保留した項目や、銘柄・通貨・日付を照合できない項目は欠損のままです。集計前に取得ログを確認し、集計後は `exceptions.json` で決算概要の除外理由を確認します。公開ページは更新されるので、同じ結果の再現には同じキャッシュを使用します。

### 配布用ファイル

```powershell
$env:PYTHONPATH = 'runtime'
$snapshot = 'test-results/fill/snapshot.json'
pnpm run build
uv run --python 3.14 python -m server --export $snapshot
uv run --python 3.14 python tools/audit_company_sales.py $snapshot sales-review.csv --axes finance-axes.csv
uv run --python 3.14 python tools/audit_statements.py $snapshot statement-coverage.csv --employees employee-coverage.csv
uv run --python 3.14 python tools/standalone.py $snapshot ../MarketAtlas.html
uv run --python 3.14 python -m unittest server.test_statements server.test_server server.test_quotes
pnpm run test:statements
pnpm run test:workspace
pnpm run test:comparison
```

## 株主還元と関連機能

「企業・決算」の通期グラフの下に株主還元の概要を表示します。[3840×2560の市場探索](screens/payout-overview.png) では10期の一覧まで見渡せます。表示倍率やパネル幅に応じて、決算グラフの列数、年次表、銘柄一覧の追加列を切り替えます。「株主還元」を選ぶと[金額と比率の推移](screens/payouts.png)を操作できます。「全米財務」→「指標セット」→「株主還元」では[銘柄間の比較](screens/payout-comparison.png)ができます。[計算方法](financial-data.md)と[実装](src/payoutModel.ts)も参照してください。

同梱の補足ファイルは通常の起動・HTML書き出し時に自動で読み込みます。再取得が必要な場合のみ、MarketLab で下記を順に実行します。SECの利用条件を確認し、SEC_USER_AGENT を設定してください。キャッシュは同じ版の3手順で共用し、取得時点を更新する場合は新しいフォルダーを使用します。

```powershell
$env:PYTHONPATH = 'runtime'
$cache = Join-Path $env:TEMP 'MarketAtlas-payouts'
uv run --python 3.14 python -X utf8 tools/collect_company_frames.py $cache --payouts
uv run --python 3.14 python -X utf8 tools/build_payouts.py $cache
uv run --python 3.14 python -X utf8 tools/verify_payout_income.py $cache
```

出力は [年次の現金支払額](data/company-payouts.json.gz) と [年次報告書で照合した純利益](data/company-payout-income.json) です。財務DBの基準日と市場名簿のハッシュが一致する版に限り適用します。APIと単体HTMLでは、企業プロフィールの `payouts[通貨][期末日]` に［配当支払額、自社株買い額、配当の提出番号、自社株買いの提出番号］が入ります。金額は開示通貨の百万単位です。HTML再生成後に `pnpm run test:payouts` でモデルと6種類のWindows表示領域を検証します。

「米国上場株」「全米財務」から[織り込み比較](growth.md)を開けます。[計算と除外判定](src/growthModel.ts)は個別の逆DCFと計算を共有します。WindowsのNode.js 26で `pnpm run test:growth` を実行すると、収録銘柄の逆算、前提変更、範囲選択、CSV、個別画面への引き継ぎ、複数の表示領域を検査できます。株価と予想の更新は `tests/quotes.mjs` で模擬配信を使います。

[提出書類と照合した残高](data/growth-balance.json)は[収集スクリプト](tools/collect_growth_balance.py)で作成します。2026年12月14日版専用です。[アナリスト予想](data/sales-estimates.json)はMarketLabから `uv run --python 3.14 python -m tools.collect_estimates` で更新できます。収録銘柄は再生成済みの単体HTMLを参照し、同日取得済みの銘柄はスキップします。サーバーは起動時に予想を読み込み、画面で後から取得した値はブラウザーに保存します。

「米国上場株」「全米財務」から[逆DCF](dcf.md)を開けます。[3840×2560での配置](screens/dcf-3840.png)は、実際の描画領域をコンテナークエリーで判定します。[計算処理](src/dcf.ts)はReactから独立しています。[補足データの組み立て](server/dcf.py)は財務スナップショットの開示値を読み、[個別確認した残高](data/dcf-filings.json)を提出書類に基づいて補います。個別確認分は2026年12月14日版に限定しています。更新時は基準日、株式分割・株式クラス、提出書類、株数の概算に使う市況の日付を再確認してください。

Node.js 26 の `pnpm run test:dcf` で計算例・複数解・欠損・開示の照合、再生成した単体HTMLの画面と連動操作を検証します。`pnpm exec node tests/quotes.mjs <データJSON>` はローカルの模擬配信で取得値の変更と手入力の維持を確認します。Python側では `server.test_server` が株数・債務の組み立てを検証します。

「米国上場株」「全米財務」に[多軸比較](peers.md)を追加。GOOG を初期の「事業構造」で開くと、PSRの対中央値の差が業種横断と同セクターで逆転する[画面例](screens/peers-1920.png)を再現できます。比較条件は同じ対象の画面を開いている間保持します。既存の「類似銘柄」や推定PSRモデルの定義は変更していません。

[trends.ts](src/trends.ts)で企業グラフの履歴から3年の4指標を計算し、[peerModel.ts](src/peerModel.ts)で発行体の重複除外、重み付きの順位距離、比較集団別の統計を処理します。[company-reports.json](data/company-reports.json)の `annualCash` は期末ごとの［営業CF、設備投資支出の正の値］で、開示通貨の百万単位です。TSMとASMLの2022・2023年を補足しました。Windowsで `pnpm run test:peers` は Node.js 26 からモデルと単体HTMLを検証します。株価更新との独立性は `pnpm exec node tests/quotes.mjs <書き出したJSONのパス>` で模擬配信を使って確認できます。

「米国上場株」「全米財務」から[企業風土・技術文化](culture.md)を開けます。全5,571銘柄のうち初期設定で技術・ロマン・CEO支持率がそろうのは478銘柄です。[比較画面](screens/culture.png)・[分布表](screens/culture-distribution.png)・[全件CSV](culture-screen.csv) を収録しました。非商用の調査用です。

**[技術職 × 理念](screens/culture-fixed.png)** は、技術職口コミとGitHub継続率、理念と目標の社員調査を同じ配点で比較します。両方を収録した22社・23銘柄のうち、CEO支持率まで揃うのは16銘柄です。ロマンの「理念と目標」は47社・48銘柄、技術の「2期の研究配分」は1,581社・1,590銘柄を収録しています。

風土データは `data/culture.json.gz` に収録し、書き出し時に市場名簿のハッシュと発行体を照合します。既存財務142指標とは別に比較用30指標を画面で追加します。スコアは `tools/culture_scores.py` で計算します。GitHub集計値は `data/culture-github.csv`、勤務先別の社員調査は出典付きの `data/culture-mission.csv` にあります。再採点するときは以下の環境変数を設定し、ビルド前に `uv run --python 3.14 python -X utf8 tools/build_culture.py --rescore` を実行します。通常のビルドでは再取得や再採点は不要です。

Edge / Chromeを最大化し、必要に応じてF11を使用します。市場探索の右側に決算を表示します。倍率を計算できる銘柄は、表示領域が1800×1080 CSSピクセル以上なら6分割です。

- [企業別の推移](screens/windows-valuation.png) は「企業・決算」→「PER・PSR」で表示。通期・四半期、凡例、対数目盛、数値表が使えます。左側の銘柄間の散布図は「全米財務」→「指標セット」→「PER × PSR」です。
- 対象5,571銘柄。更新後の通期・半期・四半期と各指標の件数は [財務データ仕様](financial-data.md) と [指標一覧](finance-axes.csv) にあります。
- 企業グラフは期末時価総額の推定値を使用。四半期は連続4期合計。散布図は収録時の市況と通期実績。赤字、売上ゼロ、通貨不一致、株価と株数の照合不能などは該当する倍率が空欄です。[計算方法と収録範囲](financial-data.md) も参照。

## 補足データの確認結果

- 元のDBは読み取り専用です。委任状に由来していた767銘柄・2,583期の純利益は、[元の金額と年次報告書を照合した記録](data/company-proxy-income.json) に従って補正しました。ほかにCBAN・FCBC・FFR・MUX・WTRGの26項目を[開示資料](data/company-reports.json)で個別に補正しました。決算履歴の補足はこの補正後の空欄だけを対象にします。
- Stock Analysis の決算概要は取得候補2,944件のうち1,887件を取得、362件は該当ページなし、695件はアクセス制限（HTTP 429）で保留しました。SEC、FDIC、Yahoo Financeの補足を含めた結果は [銘柄ごとの一覧](statement-coverage.csv) を参照してください。
- [分割表示の画面例](screens/statement-panels.png) と [従業員数の確認表](employee-coverage.csv) を追加・更新しました。社員数と業績の比較は測定日と期末が一致する場合に限ります。

## 個別の照合記録

- BNは再編前の旧親会社、HONAは航空宇宙事業、VYLRは種子事業の通期実績を追加。MFCは年次報告書の総収益をカナダドルのまま表示します。HONAとVYLRの分社前の業績には親会社からの費用配賦などが含まれます。
- AENT、FIX、FLS、CFRを個別に照合しました。FIXは通期と第1四半期の取り違え、CFRは横断比較側の部分収益を修正。金額の一致を確認できた他銘柄も補正し、同業PSR順位を再集計しました。[売上の要確認一覧](sales-review.csv) は43銘柄から21銘柄に減りました。同じ決算月に米ドルの通期履歴が1件あり、差が横断比較の絶対額の1%と1,000米ドルを両方超える場合に掲載します。
- Vは2018〜2026年の9月末、BRK.A/Bは2018〜2025年の12月末と2026年の3・6・9月末で[換算株数の開示](data/company-share-classes.json)を確認しました。「PER・PSR」で対象期を固定すると「換算株数の出典」を開けます。各クラスの時価総額は発行体全体の推定値で、合算すると重複します。

## 実装と検証

- [server/company_finance.py](server/company_finance.py) で銘柄・通貨・期別に欠損項目を補完。[server/dataset.py](server/dataset.py) でAPIとHTMLの両方に適用しています。元のDuckDBは読み取り専用で維持しました。金融の収益合計、公益の営業収益、税込の契約収益などを追加。[個別の開示資料](data/company-reports.json) と [株式分割](data/company-splits.csv) に出典を保存しました。
- グラフは [Company.tsx](src/Company.tsx)、[Valuation.ts](src/Valuation.ts)、[Overlay.tsx](src/Overlay.tsx)、指標セットは [model.ts](src/model.ts)、Windows用の寸法は [workspace.css](src/workspace.css) にあります。
- Windows のヘッドレスブラウザーで3840×2560から1536×900まで6種類の表示領域を確認しました。実モニターでの確認は未実施です。再生成の手順は上の「配布用ファイル」を参照してください。決算の検証にはサーバーの単体テストと `tests/statements.mjs` を使います。

補足ファイル `data/company-charts.json.gz` は同梱済みです。再取得するときだけ `tools/collect_company_frames.py` と `tools/build_company_charts.py` をこの順に実行し、それぞれに同じキャッシュディレクトリを渡します。SECの利用条件を確認し、環境変数 `SEC_USER_AGENT` を設定します。日付や市況を更新する際は固定日付、DBハッシュ、CSVの件数とテスト値を見直します。

## 次に確認すること

1. [残り21銘柄](sales-review.csv)のうち、MNSBとMNSBPは同一発行体です。利息費用控除前後の総収益と契約収益を区別し、四半期との整合を確認してください。KOPN、OWL、XPOFなどは第4四半期を差額計算しているため、通期と同じ範囲の9カ月累計も確認します。金額の大小だけで採用を決めません。
2. 通期売上未収録の211銘柄は、通期そのものがない192銘柄と、通期の売上欄が空いている19銘柄に分けて確認します。ほかに過去の期だけに売上がある38銘柄があります。発行体の変更、開示通貨、対象期間、事業範囲を確認してください。
3. Vの四半期末など、換算株数の裏付けがない期には倍率を出していません。AI調査、同業モデルの推定PSRなどは元DBの事前集計を維持しているため補足後のチャートと異なることがあります。
