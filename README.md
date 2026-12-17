# MarketAtlas

**[AI恩恵ランキングを直接開く](AI-Outlook.html)**　2026年12月17日から1年の事業効果を87社で比較できます。アプリでは「米国上場株」または「全米財務」→「画面全体」→「AI恩恵・1年」を選択します。**間接** を押すと、顧客のAI活用で需要が増え得る32社を、アプリの運用や実験機器などの支出先で絞れます。[一覧CSV](MarketLab/ai-outlook.csv) ・ [採点の根拠と注意点](MarketLab/ai-outlook.md) ・ [Cloudflareの表示例](MarketLab/screens/outlook-cloudflare.png)

Windows で [Start.cmd](Start.cmd) を起動し、Edge または Chrome を最大化します。起動中は [AI恩恵・1年](http://127.0.0.1:8741/?view=outlook#ai-outlook) を直接開けます。固定データをオフラインで見る場合は、書き出し済みの MarketAtlas.html を直接開けます。

### 別のPCで起動する

`git pull` 後は、起動中のサーバーを Ctrl+C で止めて [Start.cmd](Start.cmd) を実行し、新しく開いたタブを使います。**「米国上場株」→「画面全体」→「AI恩恵・1年」** は、リポジトリに含まれる市場データと調査時点の業績だけでも利用できます。

全米財務・SBI掲載・旧調査も使う場合に、別途コピーが必要なのは **`market_lab.duckdb` 1個** です。Git の管理対象外なので、初回とDB更新時に次の手順で移します。

1. 元のPCで [稼働情報](http://127.0.0.1:8741/api/health) の `database` にあるファイルを確認します。標準の場所は `MarketLab\data\market_lab.duckdb` です。
2. 移行先のサーバーを Ctrl+C で止め、既存のDBを退避します。リポジトリを更新し、コピーしたファイルを `MarketLab\data\market_lab.duckdb` に置きます。
3. [Start.cmd](Start.cmd) を起動します。2026年12月14日版の起動ログには `finance=5571 axes=142` と表示されます。`finance=0` の場合は、画面上部の「復旧手順」または稼働情報の `financeIssue` を確認してください。

### 画面の使い方

- **銘柄の比較**　「米国上場株」か「全米財務」で、左側の「指標セット」から「従業員数と売上高」を選びます。散布図の横軸、分布、平行座標、一覧に人数が出ます。
- **1社の推移**　右側の「企業・決算」で通期・半期・四半期を切り替えます。従業員数は測定日別に表示します。数値表で † のある日付を選ぶと、補足した項目と資料を確認できます。
- **画面を切り替える**　「画面全体」から逆DCF、織り込み比較、多軸比較、企業風土を開きます。「分割表示」で左の比較と右の企業情報に戻れます。使える幅が狭い場合は「通常表示」に戻ります。
- **未収録を確認する**　「絞り込み」→「決算」で履歴の有無を絞れます。[銘柄別一覧](MarketLab/statement-coverage.csv) には決算期数、各項目の収録状況、従業員数、資料のリンクがあります。

[分割表示の画面例](MarketLab/screens/statement-panels.png)　[従業員数の一覧](MarketLab/employee-coverage.csv)　[データの定義と注意点](MarketLab/financial-data.md)　[更新・検証の手順](MarketLab/HANDOFF.md)
