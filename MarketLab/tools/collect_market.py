"""個人研究用の米国市場断面。Python 3.11+、標準ライブラリのみ。

実行例
  py -3.14 tools/collect_market.py
  py -3.14 tools/collect_market.py --from-cache C:/path/to/cache --observed 2026-12-14

指定なしで3件の公開ファイルを読み取る。自動の定期取得はしない。
再配布・公開・商用利用の権利は含まれない。各提供元の利用条件を確認すること。
取得した日と相場データの日付は別。Nasdaq の価格の基準時刻は不明。
"""
from __future__ import annotations

import argparse
import csv
from collections import Counter
from datetime import date, datetime, timedelta, timezone
import hashlib
import io
import json
import math
from pathlib import Path
import re
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
DIRECTORY = "https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt"
BASE = "https://raw.githubusercontent.com/zyhe16/top-us-stock-tickers/main/data/v2/"
REPO = "https://github.com/zyhe16/top-us-stock-tickers"
JST = timezone(timedelta(hours=9))
SOURCES = {"traded.txt": DIRECTORY, "manifest.json": BASE + "manifest.json", "tickers.csv": BASE + "tickers.csv"}
EXCHANGES = {"Q": "NASDAQ", "N": "NYSE", "A": "NYSE American", "P": "NYSE Arca",
             "Z": "Cboe BZX", "F": "TXSE", "V": "IEX", "M": "NYSE Texas"}


def fetch(url: str) -> bytes:
    req = Request(url, headers={"User-Agent": "MarketLab-Personal/1.0"})
    with urlopen(req, timeout=35) as response:
        data = response.read(10_000_001)
    if len(data) > 10_000_000:
        raise ValueError("大きすぎるファイルを検出しました。")
    return data


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def text(value: str | None) -> str | None:
    value = (value or "").strip()
    return None if value.lower() in {"", "uncategorized", "n/a", "--"} else value


def number(value: str | None, *, positive=False, integer=False):
    clean = text(value)
    if clean is None:
        return None
    x = float(clean)
    if not math.isfinite(x) or (positive and x <= 0):
        return None
    if integer:
        return int(x) if x.is_integer() else None
    return x


def name_agrees(a: str, b: str) -> bool:
    # 記号照合を補う保守的な社名確認。恒久IDへの照合ではない。
    def key(name: str) -> str:
        name = re.sub(r"^the\s+", "", name.lower())
        return re.sub("[^a-z0-9]", "", name)[:6]
    left, right = key(a), key(b)
    return bool(left and right) and (left.startswith(right) or right.startswith(left))


def classify(symbol: str, name: str, industry: str | None):
    """取引所フラグと名称による候補の選別。法的な証券種別を保証しない。"""
    n = name.lower()
    adr = bool(re.search(r"\b(?:ads|adr)s?\b|american deposita?ry|american depository", n))
    if "$" in symbol or symbol.endswith((".W", ".R", ".U")):
        return None, "special_symbol"
    if re.search(r"\b(warrants?|etns?|etfs?|bonds?|notes?|debentures?|strats|zones|corts)\b|\d\s*%|\babs\b.*certs|synthetic fixed-income securities", n):
        return None, "warrant_or_debt"
    if not adr and re.search(r"\b(pref(?:erence|erred)?|pfd|rights?)\b", n) and "pfd 3 ordinary shares" not in n:
        return None, "preferred_or_right"
    if not adr and re.search(r"\bunits?\b", n) and not re.search(r"\b(common|limited partner|partnership|trust) units?\b", n):
        return None, "packaged_unit"
    if re.search(r"\bfunds?\b|graniteshares gold trust|capital trust i$|blackrock.*trust|\b(municipal|opportunity|duration|dividend|term) trust\b|(?<!realty )\bincome trust\b", n):
        return None, "fund_or_trust"
    if adr:
        return "ADR等", None
    if industry == "Blank Checks" or re.search(r"\bspac\b|acquisition (corporation|company|corp|ltd)", n):
        return "SPAC候補", None
    if re.search(r"when.issued|beneficial interest|\bunits?\b|\btrust\b", n):
        return "区分要確認", None
    if re.search(r"\b(?:common|ordinary|capital)\s+(?:stocks?|shares?)\b", n):
        return "普通株等", None
    return "区分要確認", None


def build(files: dict[str, bytes], observed: date):
    info = json.loads(files["manifest.json"])
    manifest = info["files"]["data/v2/tickers.csv"]
    if sha(files["tickers.csv"]) != manifest["sha256"]:
        raise ValueError("銘柄CSVのハッシュが配信元の目録と一致しません。前のデータを保持します。")
    fetched = info["sources"]["nasdaq"]["fetchedAt"]
    fetched_at = datetime.fromisoformat(fetched.replace("Z", "+00:00"))
    if fetched_at.tzinfo is None:
        raise ValueError("取得時刻のタイムゾーンが不明です。")
    csv_rows = csv.DictReader(io.StringIO(files["tickers.csv"].decode("utf-8-sig")))
    quotes = {}
    for q in csv_rows:
        # Nasdaq スクリーナーの BRK/B はディレクトリの BRK.B に対応。
        code = q["symbol"].strip().replace("/", ".")
        if not code or code in quotes:
            raise ValueError(f"スクリーナーの記号を一意に正規化できません。{code}")
        quotes[code] = q
    if len(quotes) != manifest["rows"] or len(quotes) < 3000:
        raise ValueError("スクリーナーの行数が不正です。")
    directory = files["traded.txt"].decode("utf-8-sig")
    stamp = re.search(r"File Creation Time:\s*(\d{10}:\d{2})", directory)
    if not stamp:
        raise ValueError("公式銘柄表の生成日時を確認できません。")
    created = datetime.strptime(stamp[1], "%m%d%Y%H:%M")
    if abs((created.date() - fetched_at.date()).days) > 7:
        raise ValueError("取引所名簿と市況の取得日の差が7日を超えています。")
    records = csv.DictReader(io.StringIO(directory), delimiter="|")
    directory_ids = set()
    names_to_review = []
    rows = []
    excluded = Counter()
    missing_cap_zero = 0
    for r in records:
        if r["Nasdaq Traded"].startswith("File Creation Time:"):
            continue
        code = r["Symbol"].strip()
        if not code or code in directory_ids:
            raise ValueError(f"公式名簿の空欄または重複記号を検出。{code}")
        directory_ids.add(code)
        # Nasdaq Traded=N のNYSE上場株（例 BRK.A）も母集団に残す。
        if r["Test Issue"] != "N":
            excluded["test"] += 1
            continue
        if r["ETF"] != "N" or r["NextShares"] == "Y":
            excluded["etf"] += 1
            continue
        name = " ".join(r["Security Name"].split())
        quote = quotes.get(code, {})
        if quote and not name_agrees(name, quote["name"]):
            names_to_review.append(code)
            quote = {}
        industry = text(quote.get("industry"))
        kind, reason = classify(code, name, industry)
        if reason:
            excluded[reason] += 1
            continue
        if number(quote.get("market_cap")) == 0:
            missing_cap_zero += 1
        market_cap = number(quote.get("market_cap"), positive=True)
        rows.append({
            "ticker": code, "name": name, "exchange": EXCHANGES.get(r["Listing Exchange"]),
            "sector": text(quote.get("sector")), "industry": industry,
            "cap": market_cap, "price": number(quote.get("price"), positive=True),
            "change": number(quote.get("percent_change")), "volume": number(quote.get("volume"), positive=True, integer=True),
            "country": text(quote.get("country")), "ipoYear": number(quote.get("ipo_year"), positive=True, integer=True),
            "sp500": {"True": True, "False": False}.get(quote.get("is_sp500")),
            "kind": kind, "matched": bool(quote),
        })
    if len(rows) < 3500 or sum(r["matched"] for r in rows) < len(rows)*0.9:
        raise ValueError("銘柄件数または結合率が要確認のため、更新を中止しました。")
    missing = {field:sum(row[field] is None for row in rows) for field in rows[0]}
    meta = {
        "source": "Nasdaq Trader / Nasdaq Stock Screener (zyhe16/top-us-stock-tickers v2)",
        "url": REPO, "observed": observed.isoformat(), "asOf": None,
        "quoteFetchedAt": fetched, "directoryCreated": created.isoformat(timespec="minutes"),
        "notes": (f"Nasdaq Trader 名簿（{created.date()}作成）からETF・テスト銘柄を除き、名称・記号で優先株、債券、ファンド等を除外した米国上場株の候補。"
                  f"市況はNasdaqスクリーナーの公開スナップショット（{fetched_at:%Y-%m-%d %H:%M} UTC取得、zyhe16経由）。"
                  "価格・変動率の基準時刻は不明で、終値・リアルタイム値ではありません。時価総額0は未取得扱い。複数株式クラスの時価総額は重複し得ます。"
                  "種別は機械分類、照合は記号と社名先頭による暫定判定です。S&P 500該当フラグは同資料収録のWikipedia照合。個人研究用。"),
        "sources": SOURCES, "sourceHashes": {key:sha(b) for key,b in files.items()},
        "firstPartyQuotes": info["sources"]["nasdaq"]["url"],
        "terms": [REPO+"/blob/main/docs/DATA_LICENSE.md", "https://www.nasdaq.com/legal"],
        "directoryCount": len(directory_ids), "screenerCount": len(quotes), "rowCount": len(rows),
        "matchedCount": sum(r["matched"] for r in rows), "excluded": dict(excluded),
        "missing": missing, "zeroCapAsMissing":missing_cap_zero,
        "kinds": dict(Counter(r["kind"] for r in rows)),
        "nameMismatch": [r["ticker"] for r in rows if r["ticker"] in names_to_review]
    }
    return {"meta":meta,"rows":rows}


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--from-cache",type=Path,help="traded.txt, manifest.json, tickers.csv を含むフォルダ")
    ap.add_argument("--observed",type=date.fromisoformat,help="キャッシュを取得した日（日本時間 YYYY-MM-DD）")
    ap.add_argument("--out",type=Path,default=ROOT/"data"/"market.json")
    args = ap.parse_args()
    if bool(args.from_cache) != bool(args.observed):
        ap.error("--from-cache と --observed は併せて指定してください。")
    files = {k:(args.from_cache / k).read_bytes() if args.from_cache else fetch(v) for k,v in SOURCES.items()}
    result = build(files, args.observed or datetime.now(JST).date())
    previous = json.loads(args.out.read_text(encoding="utf-8")) if args.out.is_file() else None
    if previous and any(result["meta"][f] < previous["meta"][f] for f in ["quoteFetchedAt","directoryCreated"]):
        raise ValueError("取得したデータは前回より古いため更新しません。")
    args.out.parent.mkdir(parents=True,exist_ok=True)
    tmp=args.out.with_suffix(".partial")
    tmp.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":"),allow_nan=False),encoding="utf8")
    tmp.replace(args.out)
    print(json.dumps(result["meta"],ensure_ascii=False,indent=2))


if __name__=="__main__":
    main()
