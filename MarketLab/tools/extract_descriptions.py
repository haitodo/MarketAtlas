"""保存済みのSBI掲載一覧から事業概要を復元する。通信は行わない。

MarketLab 直下で py -3.14 tools/extract_descriptions.py 保存した一覧.html
元DBに保存したHTMLのハッシュ、行番号、銘柄記号、名称、市場を検証する。
"""

import argparse
from collections import Counter
from contextlib import closing
from hashlib import sha256
import html
import json
import os
from pathlib import Path
import re
import tempfile
import unicodedata

import duckdb

ROOT = Path(__file__).resolve().parents[1]

# 公式の業種分類ではない。会社名・ティッカーを分類条件に使わず、
# 概要に下記の語が現れたときだけ表示する。複数分野に該当すれば未分類。
KEYWORDS = {
    "半導体": r"半導体|集積回路|マイクロプロセッサ|メモリーチップ|マイクロチップ",
    "ソフトウェア・IT": r"ソフトウェア|ソフトウエア|ソフト会社|ソフト開発|ソフトメーカー|データベースソフト|クラウド(?!向け)|SaaS|サイバーセキュリティ|セキュリティソフト|ネットワークセキュリティ|IT(企業|サービス|ソリューション|コンサルティング|インフラ)",
    "ネットサービス": r"ソーシャルネット|インターネット検索|検索エンジン|オンライン広告|デジタル広告|インターネット広告|ソーシャルメディア|ネット広告|SNS|検索サービス",
    "通信": r"通信会社|通信事業|通信業|通信網|電話会社|電気通信|携帯電話サービス|無線通信|通信サービス|通信機器|通信ソリューション|通信プロバイダ|電気通信",
    "医薬・バイオ": r"医薬|製薬|新薬|創薬|治療薬|治療法の開発|ワクチン|臨床段階|バイオテクノロジー|バイオ技術|遺伝子治療|ゲノム編集",
    "医療・機器": r"医療(?!保険)|ヘルスケア|病院|診療|歯科|臨床検査|手術システム|手術機器|診断機器",
    "銀行": r"銀行|バンキング",
    "保険": r"保険|損保|生命保険|生保会社",
    "金融・投資": r"金融|証券(会社|取引所)|資産運用|投資(信託|ファンド|管理|運用|会社|顧問)|融資|貸付|(?<![ドク])ローン|決済サービス|クレジットカード|先物取引所",
    "不動産・建設": r"不動産|住宅建|建設会社|住宅メーカー|建築会社|建設業者|建設工事|建設サービス|建設資材|建築資材",
    "資源・鉱業": r"採掘|鉱山|鉱業|鉱物|金鉱|探鉱|石油|天然ガス|石炭|油田|ガス田|原油|石油精製",
    "電力・公益": r"電力|発電(会社|事業|所|サービス)|送電|水道|公益事業|再生可能エネルギー|太陽光発電",
    "化学・素材": r"化学品|化学製品|化学会社|化学メーカー|化学工業|化学物質|塗料|製紙|鉄鋼|製鉄|金属(加工|製品)|繊維メーカー|樹脂(製品|メーカー)|木材製品|素材メーカー",
    "電子・機械": r"電子(機器|部品|製品|装置)|電気機器|電気機械|精密機器|産業(用機|機械|機器)|工作機械|機械メーカー|ロボット|コネクター|プリント基板|制御機器|パソコン|コンピューター?メーカー|光学機器|空調設備",
    "自動車": r"自動車(?!保険)|乗用車|商用車|中古車|タイヤメーカー",
    "航空・宇宙": r"航空機|航空宇宙|宇宙開発|宇宙関連|人工衛星|航空会社|格安航空|航空部品|ドローン",
    "輸送・物流": r"貨物|運輸|海運|物流|輸送|宅配|鉄道|タンカー|船舶",
    "食品・飲料": r"食品|食料品|鶏卵|食肉|飲料|ビール|コーヒー|菓子|乳製品|ソフトドリンク|ファ[ー]?ストフード|ワイン|飲食店|レストラン",
    "小売・通販": r"小売|百貨店|スーパーマーケット|電子商取引|ネット通販|通信販売|Eコマース|オンライン販売|ECサイト|ディスカウントストア|リテールチェーン|ネットショップ",
    "娯楽・メディア": r"放送|(?<!ソーシャル)メディア|映画|ゲーム|娯楽|エンターテイ?ンメント|テーマパーク|カジノ|動画配信",
    "旅行・宿泊": r"ホテル|宿泊|旅行|観光|クルーズ船|リゾート",
}
RULES = {k: re.compile(v, re.IGNORECASE) for k, v in KEYWORDS.items()}


def classify(description: str) -> str | None:
    text = re.sub(r"\s+", "", unicodedata.normalize("NFKC", description))
    matches = {name for name, pattern in RULES.items() if pattern.search(text)}
    # 銀行・保険は金融に包含され、記載に「金融」も併記される場合が多い。
    if matches & {"銀行", "保険"}:
        matches.discard("金融・投資")
    if "半導体" in matches and re.search("半導体(メーカー|会社|企業|製造装置)", text):
        matches -= {"娯楽・メディア", "電子・機械", "通信"}
    if "医薬・バイオ" in matches and re.search("医薬品の(発見|開発|製造)|製薬会社", text):
        matches.discard("医療・機器")
    if "資源・鉱業" in matches and re.search("石油.{0,15}探鉱", text):
        matches.discard("化学・素材")
    if matches == {"資源・鉱業"} and re.search("仮想通貨|暗号資産|ビットコイン", text):
        return None
    return next(iter(matches)) if len(matches) == 1 else None


def _clean(value):
    return " ".join(html.unescape(re.sub(r"<[^>]+>", " ", value)).split())


def _tables(raw: bytes):
    # DB作成時のsbi.pyと同じ文字コード、タグ除去、空白正規化。
    text = raw.decode("cp932", errors="replace")
    text = re.sub(r"(?is)<!--.*?-->|<script.*?</script>|<style.*?</style>", "", text)
    for table in re.findall(r"(?is)<table\b[^>]*>(.*?)</table>", text):
        rows = [
            [_clean(cell) for cell in re.findall(r"(?is)<t[hd]\b[^>]*>(.*?)</t[hd]>", tr)]
            for tr in re.findall(r"(?is)<tr\b[^>]*>(.*?)</tr>", table)
        ]
        if rows and rows[0] and rows[0][0] == "ティッカー":
            yield rows


def extract_descriptions(path: Path, db: Path) -> dict:
    raw = path.read_bytes()
    with closing(duckdb.connect(str(db), read_only=True, config={"enable_external_access": False})) as con:
        digest, observed = con.execute(
            "SELECT sha256,observed_on_jst FROM sbi_sources WHERE page='universe'"
        ).fetchone()
        expected = con.execute(
            "SELECT row_id,ticker,name_raw,market_raw,category FROM sbi_symbol_review ORDER BY row_id"
        ).fetchall()
    if sha256(raw).hexdigest() != digest:
        raise ValueError("DBを作成した時点とHTMLが異なります。異なる版の結合を中止しました。")
    prefix = observed.strftime("%Y%m%d")
    descriptions, identities = {}, []
    for table_number, rows in enumerate(_tables(raw), 1):
        group = {1: "普通株式欄", 2: "ETF欄"}.get(table_number, "ADR・NYRS欄")
        for i, row in enumerate(rows[1:], 1):
            row_id = f"{prefix}-{table_number:02d}-{i:04d}"
            identities.append((row_id, row[0], row[1], row[-1] or None, group))
            if group == "ETF欄":
                continue
            if len(row) != 4 or rows[0][2] != "事業内容" or not row[2] or "\ufffd" in row[2]:
                raise ValueError(f"事業概要の列を確認してください。{row_id}")
            descriptions[row_id] = {
                "ticker": row[0], "description": row[2], "group": classify(row[2]),
            }
    if not descriptions or identities != expected:
        raise ValueError("銘柄一覧の行、ティッカー、名称、市場、掲載欄がDBと一致しません。")
    return descriptions


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("html", type=Path)
    args = parser.parse_args()
    data = ROOT / "data"
    descriptions = extract_descriptions(args.html, data / "market_lab.duckdb")
    temporary = tempfile.NamedTemporaryFile(dir=data, mode="w", encoding="utf8", delete=False)
    try:
        with temporary:
            json.dump(descriptions, temporary, ensure_ascii=False, separators=(",", ":"))
        os.replace(temporary.name, data / "descriptions.json")
    finally:
        Path(temporary.name).unlink(missing_ok=True)
    print(len(descriptions), Counter(row["group"] for row in descriptions.values()))


if __name__ == "__main__":
    main()
