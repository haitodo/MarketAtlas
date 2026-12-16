# Market Atlas ｜ AIの需要、取引先、利益と株価

2026年12月14日のローカル研究用スナップショット。 [アプリを開く](../MarketAtlas.html)　・　[操作説明](README.md)　・　[既存の財務仕様](financial-data.md)

## 最初に試す経路

**全米財務 → AI多層グラフ → MSFT → NVDA → FN** を選びます。Microsoft の Azure における NVIDIA の採用と、Fabrinet の NVIDIA 向け売上の開示は、それぞれ別の事実です。

- Microsoft と NVIDIA の線を押すと [Anthropic の発表](https://www.anthropic.com/news/microsoft-nvidia-anthropic-announce-strategic-partnerships) を確認できます。NVIDIA の売上のうち Microsoft が何割かは、ここからは求まりません。
- FN の線では [2026年6月期の開示](https://www.sec.gov/Archives/edgar/data/1408710/000140871026000028/fn-20260626.htm) から抽出した売上比率が16.3%です。仮にこの顧客向けの売上だけが10%減ると、全社売上への機械的な影響は約−1.63%です。粗利や固定費への影響は別途検討が必要です。
- 直近通期の増収分の営業利益率は、NVIDIA が約57.3%、Fabrinet が約11.3%です。全社の前年差を使っており、両社の決算月も異なります。対象契約だけの取り分や、段階間で合計100%になる配分を示す値ではありません。
- 「この経路で絞る」で3銘柄を既存のグラフへ反映します。他の絞り込み条件と交差します。選択した経路を変えた後に絞り込みボタンを再度押すと、銘柄集合を更新できます。
- 「ANT → NVDA → LITE」では光部品の購入と出資が別の線です。[購入コミットと20億ドルの出資の発表](https://nvidianews.nvidia.com/news/nvidia-announces-strategic-partnership-with-lumentum-to-develop-state-of-the-art-optics-technology) を切り替え、出資額を調達額に加えないことを確認できます。

## カバレッジ

| 内容 | DBでの対象 | 読み方 |
| --- | ---: | --- |
| 年次報告書の索引 | 105,987件 | 2009年以降、2026年11月30日までの上場廃止企業等も含む外部パネル |
| 顧客・仕入先の開示 | 38,577件 | 匿名20,125件、合算・政府・未照合も原表に保持 |
| 現在の上場企業間でつながる開示 | 3,506件 | 顧客別売上3,428件、仕入先別78件。624発行体。供給側で売上比率を開示した企業は420社、仕入比率の報告側は5社 |
| AI関連の当事者発表 | 24資料、47件 | 採用・契約・計画・パートナー・出資。金額のある13件は規模、下限、上限を注記 |
| 抽出候補 | 8,133件 | 10-K候補3,056件、AI関連記事の供給・依存・資本候補5,077件。初期表示はオフ |
| ネットワーク全体 | 11,686件、4,140方向別ペア | 開示・発表は3,553件、810方向別ペア。履歴の重複や別資料の同一案件を含む。全層では1,960の上場発行体と名簿外のOpenAIに接続 |
| 株価 | 14,666,192日足 | 2010年1月4日〜2026年12月11日。5,428銘柄のうち5,077銘柄は従前より古い期間あり。全期間一律の収録ではない |
| 決算時系列 | 4,992発行体、207,478期間 | 53,463通期、154,015四半期。項目の一部だけの期間も含む。売上と営業利益の両方があるのは3,763発行体の136,792期間 |
| 同業モデル | 3,050銘柄 | 1,942銘柄は同じ業種、残りはセクター。増収分の利益率は1,900銘柄 |
| 調査辞書 | 106 / 290項目 | 今回の追加は顧客別売上比、仕入先別費用比、顧客集中度、関係の種類、関係の金額。銘柄軸は補足を含め124個 |

## グラフと数値の約束

**取引方向**　矢印は需要側から供給側、または出資者から出資先。顧客別売上比率の分母は矢印の先の企業の売上、仕入比率の分母は矢印の元の企業の調達額です。採用、製造パートナー、販売代理店や決済プラットフォームへの依存も含み、直接の発注を保証しません。業種や価格相関だけで取引関係を作っていません。

**期間と経路**　公表期間で開示とニュースを選びます。発表は契約日や稼働日とずれる場合があります。関係が継続中か、同じ製品か、時系列で連鎖したかは判断できません。「波及先を一覧で探す」は起点から最大4段の幅優先探索で、同一企業への再訪を除き最短経路を1つ表示します。先に見つかった経路を使い、同じ出発点で契約や個別開示を優先します。AIに関する企業発表だけが初期対象です。一般の顧客・仕入をオンにすると、AWSと小売のように違う事業の経路が混ざり得ます。投資と自動抽出候補は探索から除外します。

**利益が残る度合い**　増収分の営業利益率は営業利益の前年差を売上高の前年差で割ります。2025年6月以降の直近通期と同月に終わり、前年が正、売上タグが一致し、増収率が1%超の組だけです。小さい分母、製品構成や一時費用で100%を超え得ます。FCFは営業CFから設備投資等を引いた値です。

**顧客依存**　2025年6月以降の直近年次報告書を対象に、単独顧客の比率からHHIの下限を求めます。各顧客が別であると仮定して二乗和を取り、残余の二乗を加えたものが上限です。匿名顧客を含み、合算、同名重複、シェア合計100%超を除外します。匿名と実名の重複や開示の抽出誤差は残り得ます。スライダーは他の売上を一定にした単純感応度です。両段とも顧客売上比率があり期末差92日以内なら、左側を選ぶと、仕入も売上に比例すると仮定した2段目も表示します。

**価格への織り込み**　PSRは市況スナップショットの時価総額を米ドル建て通期売上高で割ったものです。市況取得は12月11日で、引用時刻は不明です。同業推定は発行体ごとに1行、評価対象の別株式クラスも除外します。業種内25社、満たさなければセクター内40社以上。説明変数は対数売上高・増収率・営業利益率・営業CF率です。比較先内で各列と対数PSRを2.5〜97.5パーセンタイルに丸め、説明変数を標準化して対数PSRをリッジ回帰します。切片は無罰則、係数の二乗和に対する重みは5です。対象企業にも比較先の変換を適用し、予測値を指数変換します。

- 乖離率は（実際のPSR ÷ 同業モデルPSR − 1）×100。残差の中央絶対偏差もDBに保存しています。未観測の将来成長、資本効率、会計差、業種内の事業差も含み、割安度やAI期待の確率を測る指標ではありません。
- 逆算年成長率は（実際のPSR ÷ 同業モデルPSR）の年数乗根から1を引いたものです。時価総額が変わらず指定年後に同業モデルの倍率に収束する、という仮定です。マイナスの場合は減収でも同倍率に近づき得ます。
- 発表前後の騰落率は、直前の取引日終値から20・60取引日後への市場未調整の変化です。MSFTの取引日を基準に、日数不一致、出来高ゼロ、前日比2倍以上・半分以下の区間を除外しました。日次対数変化の相関は2026年12月11日までの直近60営業日です。取引が原因の値動きかどうかは別途検証が必要です。

## 時系列の扱い

[SEC XBRL](https://www.sec.gov/search-filings/edgar-application-programming-interfaces) の米国会計基準のフレーム503ファイル、IFRSの30ファイルと企業別141件を取得しました。通期は349〜380日、四半期は74〜105日です。実際の開始日・終了日が一致する値だけを組み合わせます。売上は Revenues を優先し、契約売上、旧売上タグの順に補います。米ドル以外の通貨を換算していません。IFRSの追加631期間は通期のみで、近年のフレームに欠損があります。通期からの差額計算では3四半期が連続し、通期と同じ売上タグで、単独第4四半期がない場合だけ売上・営業利益・純利益を補います。15,071期間を算出し、グラフ上では白抜きにしています。CFの欠損は残します。

期末が月末に丸められた既存の比較表、取引パネルと、精密な日付を持つ時系列では期末日や採用タグ、訂正値、連結範囲が異なる場合があります。XBRLフレームは後日提出された比較値を含み、提出日の不明分もあります。名簿も現在の構成です。当時の情報だけでのバックテストには使えません。株価は月末の最終観測値を2014年から画面に収録し、日足はDBに保持しています。分割・配当調整の仕様は不明です。共通月の起点100表示は欠測や大幅な変動で止まります。USD表示にすると中断後も別区間で確認できます。

## 出典・権利と加工

- Ryufin, [edgar-supply-chain: major customers of US public companies from SEC filings (2026)](https://github.com/GerritPro/edgar-supply-chain/tree/f4bb885c3b473553a806410329c00383db402880) 。[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。CIK・取引先記号で現行名簿へ照合し、方向を需要側に統一しました。原データの確認印が付いた上場企業間の開示は309件で、残りには機械抽出の誤りがあり得ます。
- [Sampoq](https://www.sampoq.com) (2026). [Sampoq 10-K Supply-Chain Graph](https://doi.org/10.5281/zenodo.22945081), filings through 2026-11-30. [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。7〜11月末の5版を結合し、重複を除き、CIKと関連記号を照合しました。
- Sarah H. Cen, Lindsey Gailmard, Joohan Kim, Rishi Bommasani, Daniel E. Ho, Percy Liang (2026). [Mapping the AI Supply Chain](https://huggingface.co/datasets/sarahcen/ai-supply-chain/tree/379876fd89037ec292d44d06b758c0784cea9afa) 。該当候補層とその加工部分は [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) の非商用条件・継承条件が適用されます。明示的、成立済み、AI関連、方向ありと判定された供給・依存・出資を抽出し、組織名を正規化し、同じ文書の重複を除外して方向を変換しました。元資料自体は機械判定です。組織名・子会社・ブランドの集約、第三者記事、過去のティッカー変更には誤対応が残り得ます。
- [当事者発表の一覧](data/ai-announcements.tsv) は参照先と日本語の要約を収録しています。株価は [Ayush Khaire, All Stock Market Data v219](https://www.kaggle.com/datasets/ayushkhaire/all-stock-market-data-daily-updates/versions/219) で、MITの権利表示は [収集コード](tools/collect_prices.py) にあります。各資料の条件に従い、データ入りアプリは個人の非商用研究用としてお使いください。外部リンクを開くと各サイトへ接続します。

## DBの参照と再生成

読み取り専用で開いた DuckDB で実行できます。

```sql
-- 弱い候補を除き、NVIDIA に関する資料を発表順にたどる
SELECT payer, provider, observed, kind, fraction, amount_usd, period_end, note, quality, url
FROM network_links
WHERE 'NVDA' IN (payer, provider) AND kind NOT IN ('mention','ai','fund')
ORDER BY observed DESC;

-- 二段の接続候補。異なる発表日の組み合わせを含む
SELECT * FROM network_routes
WHERE demand = 'OpenAI' AND first_date >= '2024-01-01'
ORDER BY second_date DESC;

-- 実際の会計期間と算出区分
SELECT s.ticker, t.freq, t.begin_on, t.end_on, t.sales, t.op, t.fcf, t.origin
FROM network_trends t JOIN finance_security s ON s.cik::INTEGER = t.cik::INTEGER
WHERE s.ticker IN ('MSFT','NVDA','FN')
ORDER BY s.ticker, t.end_on DESC;

SELECT ticker, incremental_margin, peer_group, n, psr, baseline, gap_pct, log_mad
FROM network_valuation JOIN network_increment USING (ticker)
WHERE ticker IN ('MSFT','NVDA','FN');
```

| オブジェクト | 内容 |
| --- | --- |
| network_reports, network_disclosures | 取引先を特定できない報告を含む全パネル |
| network_announcements, network_mentions, network_ai_candidates | 当事者発表、10-K抽出、AI記事の判定と証拠 |
| network_entities, network_alias | 現行の発行体代表銘柄、名称対応表 |
| network_links, network_routes, network_overlap | 線の履歴、二段経路、発表で商流と資本の双方に現れるペア |
| network_xbrl, network_ifrs, network_series, network_ifrs_annual, network_q4, network_trends | タグと提出番号、期間別の報告値、補足値と統合ビュー |
| network_daily, network_monthly, network_event_returns, network_correlations | 長期日足・月末値、発表からの値動きと相関 |
| network_concentration, network_increment, network_valuation | 顧客集中度、増収時の利益変化、同業比較 |
| network_payload | HTMLおよびAPI用に事前集計した圧縮データ。元テーブルを編集しただけでは更新されません |

今回使用した[公開パネルの版とハッシュ](data/network-sources.json)、[SECのファイル別URLと解凍後ハッシュ](data/network-sec-sources.csv)を収録しました。SECのAPIは後の訂正で内容が変わります。資金取引、匿名顧客、同一企業の別クラスは単純合計できません。

ビルドする場合は独立した空のキャッシュに、直前版の117軸DBを before.duckdb として用意します。キャッシュと同階層の financial フォルダーに Figurewell の filings.parquet を figfilings.parquet として置きます。v219 の us.zip とともに別途必要です。データ入り完成版はそのまま閲覧できます。

1. tools 配下の network_sources.py、network_frames.py（通常と --ifrs の2回）、network_issuers.py にキャッシュフォルダーを第1引数として渡します。SECの許容レートを守り、同時に複数の収集処理を実行しないでください。発表資料の要約は data/ai-announcements.tsv にあります。
2. network_prices.py にキャッシュと us.zip の順に渡します。network_series.py、network_tables.py、network_analysis.py、network_supplement.py、network_pack.py の順に、各スクリプトにキャッシュを渡します。中間DBはキャッシュ内で再作成され、完成DBは result.duckdb です。
3. 収録件数、名寄せ、URL、利用条件を確認の上でサーバーに使用します。動作検証には server.test_server、既存操作には tests/smoke.mjs、多層グラフには tests/network.mjs を用意しています。
