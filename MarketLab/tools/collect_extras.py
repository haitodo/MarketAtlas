"""MarketLab 2026-12-14. Public reference series and consolidated short positions.

Python 3.10+ (stdlib). From the workspace run
    py outputs/MarketLab/tools/collect_extras.py --download
Omit --download to reuse cached sources. Output is a staging file for a database
build, never a rewrite of the running database. New downloads can be revised by
publishers. This script targets a fixed settlement and cut-off, not live data.
"""
import argparse
import csv
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.request import Request, urlopen
from xml.etree import ElementTree
from zipfile import ZipFile


AS_OF = "2026-12-14"
START = "2016-01-01"
SETTLEMENT = "2026-11-30"
FINRA = "https://api.finra.org/data/group/otcMarket/name/consolidatedShortInterest"
FF = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
FRED = {
    "DFF": ("policy_rate", "実効FF金利", "実効フェデラルファンド金利（%）。"),
    "DGS10": ("us_treasury_10y", "米国債10年", "米国債10年一定期間利回り（%）。"),
    "DGS2": ("us_treasury_2y", "米国債2年", "米国債2年一定期間利回り（%）。"),
    "DEXJPUS": ("fx_jpy_per_usd", "ドル円", "1米ドル当たり円。"),
    "BAMLH0A0HYM2": ("credit_market_oas_hy", "米ハイイールドOAS",
                     "ICE BofA US High Yield Index OAS（%）×100でbp。"),
    "BAMLC0A0CM": ("credit_market_oas_ig", "米投資適格OAS",
                   "ICE BofA US Corporate Index OAS（%）×100でbp。"),
    "CPIAUCNS": ("inflation", "米CPI前年比",
                 "米総合CPI-U（季節調整前）の前年同月比（%）。月初日が対象月。比較月欠測時は未収録。"),
}
SOURCES = {
    "fred.csv": ("https://fred.stlouisfed.org/graph/fredgraph.csv?id=" +
                 ",".join(FRED) + "&cosd=2015-01-01&coed=" + AS_OF),
    "ff5.zip": FF + "F-F_Research_Data_5_Factors_2x3_CSV.zip",
    "ff12.zip": FF + "12_Industry_Portfolios_CSV.zip",
    "btos_sector.xlsx": "https://www.census.gov/hfp/btos/downloads/Sector.xlsx",
    "metr.yaml": "https://metr.org/assets/benchmark_results_1_1.yaml",
    "ai_tasks.csv": ("https://huggingface.co/datasets/Anthropic/EconomicIndex/resolve/"
                     "4e5f69fab13a9c3f7d0dcc31a6f893a9818738f6/labor_market_impacts/task_penetration.csv"),
}
EXCHANGES = {"NASDAQ": {"NNM", "SC"}, "NYSE": {"NYSE"}, "NYSE American": {"AMEX"},
             "NYSE Arca": {"ARCA"}, "Cboe BZX": {"BZX"}, "TXSE": {"TXSE"}}


def check(valid, message):
    if not valid:
        raise ValueError(message)


def shortfile(offset):
    return f"short_{offset}.csv" if offset else "short.csv"


def download(cache):
    cache.mkdir(exist_ok=True, parents=True)
    for file, url in SOURCES.items():
        with urlopen(url, timeout=80) as response:
            (cache / file).write_bytes(response.read())
    offset, total = 0, 1
    while offset < total:
        payload = {"compareFilters": [{"compareType": "EQUAL", "fieldName": "settlementDate",
                                       "fieldValue": SETTLEMENT}], "limit": 5000, "offset": offset}
        req = Request(FINRA, json.dumps(payload).encode(),
                      {"Content-Type": "application/json", "Accept": "text/plain"})
        with urlopen(req, timeout=90) as response:
            total = int(response.headers["record-total"])
            check(int(response.headers["record-offset"]) == offset, "FINRA page")
            (cache / shortfile(offset)).write_bytes(response.read())
        offset += 5000
    (cache / "download.json").write_text(json.dumps({
        "total": total, "observed": datetime.now(timezone(timedelta(hours=9))).date().isoformat()
    }), encoding="utf-8")


def read_fred(cache, metrics, series, observed):
    observations = defaultdict(dict)
    with ZipFile(cache / "fred.csv") as data:
        for file in data.namelist():
            if not file.endswith(".csv"):
                continue
            for row in csv.DictReader(io.StringIO(data.read(file).decode("utf-8-sig"))):
                day = row.pop("observation_date")
                if "2015-01-01" <= day <= AS_OF:
                    for key, value in row.items():
                        if key in FRED and value not in ("", "."):
                            observations[key][day] = float(value)
    for key, (metric, label, description) in FRED.items():
        metrics[metric] = dict(label=label, status="macro",
            source="https://fred.stlouisfed.org/series/" + key,
            method=f"FRED {key}、{observed}取得版。{description}観測日基準で公表日や当時の改定前データとは異なります。")
        for day, value in observations[key].items():
            if day < START:
                continue
            if key == "CPIAUCNS":
                prev = observations[key].get(str(int(day[:4]) - 1) + day[4:])
                if not prev:
                    continue
                value = round((value / prev - 1) * 100, 8)
            elif key.startswith("BAML"):
                value = round(value * 100, 6)
            series.append([metric, day, value, key])


def read_french(cache, metrics, series):
    for file, metric, label, headers in (
        ("ff5.zip", "factor_return", "米国5因子", "Mkt-RF SMB HML RMW CMA RF"),
        ("ff12.zip", "industry_portfolio_return", "米国12業種・時価加重",
         "NoDur Durbl Manuf Enrgy Chems BusEq Telcm Utils Shops Hlth Money Other"),
    ):
        with ZipFile(cache / file) as data:
            text = data.read(data.namelist()[0]).decode("latin1")
        vintage = re.search(r"(\d{6}) CRSP database", text).group(1)
        metrics[metric] = dict(label=label, source=SOURCES[file], status="macro",
             method=f"Kenneth French Data Library、CRSP {vintage}版。{label}の月次リターン（%）。月初日は対象月を表し、公表日ではありません。")
        before, block = text.split("\n," + headers.split()[0] + ",", 1)
        check(file != "ff12.zip" or "Average Value Weighted Returns -- Monthly" in before,
              "Unexpected return weighting")
        table = csv.reader(("," + headers.split()[0] + "," + block).splitlines())
        names = [s.strip() for s in next(table)[1:]]
        check(names == headers.split(), "Unexpected portfolio columns")
        for row in table:
            if not row:
                continue
            if not re.fullmatch(r"\d{6}", row[0].strip()):
                break
            day = row[0][:4] + "-" + row[0][4:] + "-01"
            if START <= day <= AS_OF:
                for name, value in zip(names, row[1:], strict=True):
                    if name != "RF" and float(value) not in (-99.99, -999):
                        series.append([metric, day, float(value), name])


def read_census(cache, metrics, series):
    key = "industry_ai_adoption"
    sectors = {"11": "農林漁業", "21": "鉱業", "22": "公益", "23": "建設", "31": "製造",
               "42": "卸売", "44": "小売", "48": "運輸・倉庫", "51": "情報", "52": "金融・保険",
               "53": "不動産・賃貸", "54": "専門・科学技術", "55": "企業管理", "56": "支援・廃棄物",
               "61": "教育", "62": "医療・福祉", "71": "芸術・娯楽", "72": "宿泊・飲食", "81": "その他サービス"}
    metrics[key] = dict(label="業種別AI/SI利用率", status="macro", source=SOURCES["btos_sector.xlsx"],
        method="米Census BTOS業種別、公表日基準の過去2週間の利用回答率（%）。2025-11-17調査開始分から対象を生産から業務全般へ拡大。2026-10-19調査開始分からSI表記に変更。秘匿値・業種横断区分XXを除外。個社利用率には換算できません。")
    with ZipFile(cache / "btos_sector.xlsx") as data:
        def sheet(n):
            tree = ElementTree.fromstring(data.read(f"xl/worksheets/sheet{n}.xml"))
            for row in tree.findall(".//{*}row"):
                yield {re.sub(r"\d+", "", cell.get("r")): "".join(cell.itertext()).strip() for cell in row}
        dates = {r["D"]: (date(1899, 12, 30) + timedelta(days=int(r["I"]))).isoformat()
                 for r in sheet(5) if r.get("I", "").isdigit() and r.get("D", "").isdigit()}
        table = sheet(1)
        head = next(table)
        for row in table:
            if (row.get("B") != "7" or row.get("E") != "Yes" or row.get("A") not in sectors
                    or "any of its business functions" not in row.get("C", "")):
                continue
            for col, wave in head.items():
                if wave not in dates or wave < "202524" or dates[wave] > AS_OF:
                    continue
                raw = row.get(col, "")
                if re.fullmatch(r"[\d.]+%", raw):
                    value = float(raw[:-1])
                    check(0 <= value <= 100, "BTOS percentage")
                    series.append([key, dates[wave], value, row["A"] + " " + sectors[row["A"]]])


def read_ai(cache, metrics, series):
    key = "ai_benchmark_model_horizon"
    metrics[key] = dict(label="METR 50%成功時間", status="macro", source=SOURCES["metr.yaml"],
        method="METR Horizon v1.1。モデル公開日別、成功率50%相当の課題の人間による所要時間（分）の点推定。ソフトウェア等の評価で個社の業務時間を表しません。")
    text = (cache / "metr.yaml").read_text(encoding="utf-8")
    check(text.startswith("benchmark_name: METR-Horizon-v1.1"), "METR version")
    for name, block in re.findall(r"(?ms)^  ([\w.-]+):\n(.*?)(?=^  \S|^\S|\Z)", text.split("\nresults:\n")[1]):
        day = re.search(r"release_date: (\d{4}-\d\d-\d\d)", block).group(1)
        value = re.search(r"p50_horizon_length:\n(?:        .*\n)*?        estimate: ([\d.]+)", block)
        if day <= AS_OF and value:
            series.append([key, day, float(value.group(1)), name])
    key = "task_exposure_observed"
    metrics[key] = dict(label="タスク別観測曝露", status="macro", source=SOURCES["ai_tasks.csv"],
        method="Anthropic Economic Index（研究公表日2026-03-05）のタスク別 penetration（0〜1）。Claude利用に基づく代理指標で、個社の業務比率・削減率ではありません。同一タスク文・同一値は集約。")
    tasks = {}
    with (cache / "ai_tasks.csv").open(encoding="utf-8-sig", newline="") as data:
        for row in csv.DictReader(data):
            task, value = row["task"], float(row["penetration"])
            check(0 <= value <= 1 and tasks.setdefault(task, value) == value, "Ambiguous task")
    series.extend([key, "2026-03-05", value, task] for task, value in tasks.items())


def prefix(name):
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\bthe\s+", "", name.lower()))[:5]


def read_finra(cache, market, metrics, total):
    records = {}
    for offset in range(0, total, 5000):
        with (cache / shortfile(offset)).open(encoding="utf-8-sig", newline="") as page:
            for row in csv.DictReader(page):
                code = row["symbolCode"]
                check(row["settlementDate"] == SETTLEMENT and code not in records, "FINRA page overlap")
                records[code] = row
    check(len(records) == total, "Incomplete FINRA response")
    common = "FINRA 2026-11-30決済、2026-12-09公表。ティッカー（ピリオド除去）・市場・正規化社名先頭5文字の暫定照合。"
    metrics["short_interest_shares"] = dict(label="空売り残高", status="reported", source=FINRA,
         method=common + "報告済み空売り残高（株）。日々の空売り出来高とは異なります。")
    metrics["days_to_cover"] = dict(label="買い戻し日数", status="derived", source=FINRA,
         method=common + "空売り残高÷同資料平均日次出来高（日）。分母0は未収録。FINRA表示用の日数下限や丸めは未適用。")
    symbols = Counter(stock["ticker"].replace(".", "") for stock in market)
    result = {}
    for stock in market:
        ticker = stock["ticker"]
        symbol = ticker.replace(".", "")
        row = records.get(symbol)
        if not row or symbols[symbol] != 1 or row["marketClassCode"] not in EXCHANGES.get(stock["exchange"], set()):
            continue
        if not prefix(stock["name"]) or prefix(stock["name"]) != prefix(row["issueName"]):
            continue
        shares, adv = int(row["currentShortPositionQuantity"]), int(row["averageDailyVolumeQuantity"])
        check(min(shares, adv) >= 0, "FINRA values")
        result[ticker] = {"short_interest_shares": shares}
        if adv:
            result[ticker]["days_to_cover"] = shares / adv
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, default=Path("work/extras"))
    parser.add_argument("--market", type=Path, default=Path(__file__).resolve().parents[1] / "data/market.json")
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    cache = args.cache
    if args.download:
        download(cache)
    meta = cache / "download.json"
    manifest = json.loads(meta.read_text(encoding="utf-8")) if meta.exists() else dict(total=22555, observed=AS_OF)
    metrics, series = {}, []
    read_fred(cache, metrics, series, manifest["observed"])
    read_french(cache, metrics, series)
    read_census(cache, metrics, series)
    read_ai(cache, metrics, series)
    market = json.loads(args.market.read_text(encoding="utf-8"))["rows"]
    rows = read_finra(cache, market, metrics, manifest["total"])
    series.sort(key=lambda s: (s[0], s[1], s[3]))
    check(len(series) == len({(k, date.fromisoformat(d), name) for k, d, v, name in series}), "Duplicate key")
    counts = Counter(s[0] for s in series) + Counter(k for r in rows.values() for k in r)
    check(set(counts) == set(metrics), "Missing series")
    files = list(SOURCES) + [shortfile(i) for i in range(0, manifest["total"], 5000)]
    manifest.update(counts=counts, sources=SOURCES, finra=FINRA, settlement=SETTLEMENT,
                    sha256={name: hashlib.sha256((cache / name).read_bytes()).hexdigest() for name in files})
    (cache / "audit.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    target = cache / "extra.json"
    tmp = target.with_suffix(".tmp")
    tmp.write_text(json.dumps(dict(metrics=metrics, series=series, rows=rows),
                              separators=(",", ":"), ensure_ascii=False, allow_nan=False), encoding="utf-8")
    tmp.replace(target)
    print(dict(counts))


if __name__ == "__main__":
    main()
