"""固定されたデータ源からブラウザー用の断面を生成する。"""

import csv
import gzip
import json
import math
import hashlib
from contextlib import closing
from datetime import date
from pathlib import Path

import duckdb
import numpy as np
from .company_finance import attach_company_finance, update_catalog, update_psr_ranks
from .statements import attach_statements
from .dcf import attach_dcf
from .estimates import read_store
from .leadership import attach_leadership

ROOT = Path(__file__).resolve().parents[1]

# 全100社に値があり、現在の株価・予想倍率や将来リターンを含まない列。
FEATURES = (
    "revenue_ttm_usd_m",
    "revenue_yoy_pct",
    "operating_margin_pct",
    "fcf_margin_pct_derived",
    "roic_pct",
    "revenue_per_employee_usd_derived",
    "net_cash_usd_m",
)
MARKET_FEATURES = ("cap", "price", "volume", "change")


def database_paths() -> tuple[Path, Path]:
    local = ROOT / "data" / "market_lab.duckdb"
    return local, ROOT.parent / local.name


def _finance_build(con):
    if not con.execute("SELECT 1 FROM information_schema.tables WHERE table_name='finance_build'").fetchone():
        return None
    return con.execute("SELECT snapshot_date, market_sha256 FROM finance_build").fetchone()


def database_path(market_path: Path | None = None) -> Path | None:
    candidates = [path for path in database_paths() if path.is_file()]
    if not candidates:
        return None
    market = market_path or ROOT / "data" / "market.json"
    if len(candidates) == 1 or not market.is_file():
        return candidates[0]

    # Each PC may have a different pair of untracked databases. Prefer a matching
    # financial snapshot, keeping the data/ copy first when both are suitable.
    digest = hashlib.sha256(market.read_bytes()).hexdigest()
    readable = matching = None
    for path in candidates:
        try:
            with closing(database(path)) as con:
                build = _finance_build(con)
                readable = readable or path
                if build and build[1] == digest:
                    matching = matching or path
                    if con.execute("SELECT 1 FROM information_schema.tables WHERE table_name='company_summary'").fetchone():
                        return path
        except duckdb.Error:
            continue
    return matching or readable or candidates[0]


def database(path: Path | None):
    if path is None:
        raise FileNotFoundError("MarketLab/data/market_lab.duckdb がありません。")
    return duckdb.connect(
        str(path),
        read_only=True,
        config={
            "enable_external_access": False,
            "threads": 2,
            "memory_limit": "1GB",
        },
    )


def _rows(con, sql: str) -> list[dict]:
    result = con.execute(sql)
    names = [column[0] for column in result.description]
    return [
        dict(zip(names, (v.isoformat() if isinstance(v, date) else v for v in row), strict=True))
        for row in result.fetchall()
    ]


def standardized_ranks(rows: list[dict], features: tuple[str, ...] = FEATURES) -> np.ndarray:
    """列ごとに同値を平均順位に置換し、平均0・母分散1にする。"""
    x = np.asarray([[row[key] for key in features] for row in rows], dtype=np.float64)
    if len(x) < 4 or not np.isfinite(x).all():
        raise ValueError("PCAの指定列には全社の有限の値が必要です。欠損は補完しません。")
    ranked = np.empty_like(x)
    for j in range(x.shape[1]):
        _, index, counts = np.unique(x[:, j], return_inverse=True, return_counts=True)
        if len(counts) < 2:
            raise ValueError(f"PCA列の値が一定です。{features[j]}")
        midpoints = counts.cumsum() - (counts - 1) / 2
        ranked[:, j] = midpoints[index]
    return (ranked - ranked.mean(axis=0)) / ranked.std(axis=0)


def add_projection(rows: list[dict], features: tuple[str, ...] = FEATURES) -> dict:
    """順位ベースの主成分。絞り込み前の基準集合で一度だけ計算。"""
    x = standardized_ranks(rows, features)
    _, singular, vt = np.linalg.svd(x, full_matrices=False)
    axes = vt[:3].T.copy()
    # 特異ベクトルの符号は数学的に任意。最大絶対係数を正に揃える。
    for component in axes.T:
        if component[np.abs(component).argmax()] < 0:
            component *= -1
    for row, xyz in zip(rows, x @ axes, strict=True):
        row["projection_x"], row["projection_y"], row["projection_z"] = xyz.tolist()
    return {
        "features": list(features),
        "variance": ((singular[:3] ** 2) / (singular @ singular)).tolist(),
        "loadings": axes.tolist(),
    }


def market_projection(rows: list[dict]) -> dict | None:
    """市場全体の有効な4項目で計算。変動率のみ負値とゼロを認める。"""
    complete = []
    for row in rows:
        row["projection_x"] = row["projection_y"] = row["projection_z"] = None
        if all(
            type(row.get(key)) in (float, int) and math.isfinite(row[key])
            and (key == "change" or row[key] > 0)
            for key in MARKET_FEATURES
        ):
            complete.append(row)
    if len(complete) < 4 or any(len({r[k] for r in complete}) < 2 for k in MARKET_FEATURES):
        return None
    return {**add_projection(complete, MARKET_FEATURES), "count": len(complete)}


def _market(path: Path) -> dict:
    if not path.exists():
        return {
            "meta": {
                "source": "", "url": "", "observed": "", "asOf": None,
                "notes": "市場の補足ファイルは未取得です。SBIの掲載情報と調査100社のみ利用できます。",
            },
            "rows": [], "pca": None,
        }
    market = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(market.get("rows"), list) or not isinstance(market.get("meta"), dict):
        raise ValueError("market.json の meta または rows が不正です。")
    market["pca"] = market_projection(market["rows"])
    return market


def add_descriptions(sbi: list[dict], path: Path):
    """行IDとティッカーの両方が一致した事業概要だけを対応付ける。"""
    entries = json.loads(path.read_text(encoding="utf-8-sig")) if path.is_file() else {}
    for row in sbi:
        key = row["row_id"]
        item = entries.get(key)
        if item is None:
            row["description"] = row["businessGroup"] = None
            continue
        if row["ticker"] != item["ticker"] or row["category"] == "ETF欄":
            raise ValueError(f"事業概要と掲載銘柄の対応が一致しません。{key}")
        row["description"] = item["description"]
        row["businessGroup"] = item["group"]


FINANCE_FEATURES = ('revenue_yoy_pct','net_margin_pct_derived','asset_turnover','equity_ratio','cfo_margin')

def _culture(digest: str):
    path = ROOT / "data" / "culture.json.gz"
    if path.is_file():
        with gzip.open(path, "rt", encoding="utf-8") as source:
            culture = json.load(source)
        if culture.pop("marketHash") == digest:
            return culture
    return None


def _outlook_snapshot(market_path: Path, *, include_culture: bool) -> dict:
    """Use the published observations as a set, including missing values and reporting periods."""
    with (ROOT / "ai-outlook.csv").open(encoding="utf-8-sig", newline="") as source:
        results = {
            row["銘柄"]: {
                "end": row["期末"] or None,
                "freq": row["集計"],
                "sales": float(row["増収率%"]) if row["増収率%"] else None,
                "margin": float(row["営業利益率%"]) if row["営業利益率%"] else None,
                "delta": float(row["営業利益率前年差pt"]) if row["営業利益率前年差pt"] else None,
                "employees": int(row["従業員数"]) if row["従業員数"] else None,
                "staffDate": row["測定日"] or None,
            } for row in csv.DictReader(source)
        }
    if include_culture:
        culture = _culture(hashlib.sha256(market_path.read_bytes()).hexdigest())
        if culture:
            for ticker, result in results.items():
                record = culture["rows"].get(ticker, {})
                result["culture"] = {k: record[k] for k in
                                     ("investment", "benchmark", "jobs", "github", "external") if k in record}
    return results


def market_dataset() -> dict:
    """Market and AI research included in a checkout without a local DuckDB."""
    path = ROOT / "data" / "market.json"
    market = _market(path)
    if not market["rows"]:
        raise FileNotFoundError("MarketLab/data/market.json または market_lab.duckdb が必要です。")
    market["meta"]["financeIssue"] = "このPCに財務データベースがありません。"
    return {
        "market": market, "outlook": _outlook_snapshot(path, include_culture=True),
        "seed": [], "sbi": [], "metrics": [], "pca": None,
    }


def project_finance(rows):
    complete = []
    for row in rows:
        row.update(projection_x=None, projection_y=None, projection_z=None)
        if all(k in row['values'] for k in FINANCE_FEATURES):
            complete.append(row)
    if len(complete) <= 5:
        return None
    projected = [dict(r['values']) for r in complete]
    pca = {**add_projection(projected, FINANCE_FEATURES), 'count': len(complete)}
    for row, point in zip(complete, projected):
        for k in ('projection_x', 'projection_y', 'projection_z'):
            row[k] = point[k]
    return pca


def financial_data(con, market, metrics, path, *, with_statements=True):
    if not market['rows']:
        market['meta']['financeIssue'] = '市場の銘柄一覧を読み込めませんでした。'
        return {}
    build = _finance_build(con)
    if not build:
        market['meta']['financeIssue'] = 'このデータベースには全米財務が収録されていません。'
        return {}
    asof,digest=build
    # Stale price denominators are never silently applied to a new universe.
    if digest != hashlib.sha256(path.read_bytes()).hexdigest():
        market['meta']['financeIssue'] = '市場の銘柄一覧と財務データの版が一致しません。'
        market['meta']['notes'] += ' 市況が変更されたため、財務DBの再構築までは全米財務を無効にしています。'
        return {}
    from .quotes import offline
    offline(con, market)
    catalog=_rows(con,"select * from finance_catalog order by group_ja,n desc,metric_id")
    base=_rows(con,'select ticker,cik,issuer,fiscal_month as "end",filed,form,url,note from finance_security')
    refs={r['ticker']:r for r in base}
    rows=[refs[r['ticker']] for r in market['rows']]
    for r in rows:r.update(values={},projection_x=None,projection_y=None,projection_z=None)
    cur=con.execute("select ticker,metric_id,value from finance_values order by ticker,metric_id")
    while batch:=cur.fetchmany(20000):
        for ticker,key,v in batch:refs[ticker]['values'][key]=v
    context={'metrics':{m['metric_id']:{k:m[k] for k in ('label','source','method','unit')} for m in catalog if m['grain']=='series'},
             'series':[list(r) for r in con.execute('select metric_id,observed::varchar,value,series from finance_context order by metric_id,observed,series').fetchall()]}
    notes=("全米財務の横断比較は収録した直近通期を使用。企業別の倍率グラフは各期末の株価と開示株数から概算し、四半期では連続する4期の合計を使用。"
        "SEC開示をFigurewell、Company Facts、Framesおよび個別の提出書類から取得。Stock Analysis と Yahoo Finance の決算集計でも補足。非米ドルは同通貨での比率に限定。"
        "年次データのない銘柄は、利用できる四半期の残高・単独四半期の指標や市況を表示します。"
        "時価総額はNasdaqの別時点の値です。日足は12月11日、分割・配当調整の仕様は未確認です。"
        "新規保有や保有集中度は対象標本に依存します。決算訂正や名簿の生存者バイアスがあり、過去の運用成績検証には使えません。")
    estimates=read_store()
    result={'rows':rows,'asOf':asof.isoformat(),'notes':notes,
            'estimates':{k:v for k,v in estimates.items() if k in refs}}
    if con.execute("select count(*) from information_schema.tables where table_name='network_payload'").fetchone()[0]:
        result['network']=json.loads(gzip.decompress(con.execute('select gz from network_payload').fetchone()[0]))
    if con.execute("select count(*) from information_schema.tables where table_name='company_summary'").fetchone()[0]:
        profiles={t:dict(industry=i,summary=b,staff=[]) for t,i,b in
                  con.execute("select ticker,industry_ja,business_ja from company_summary order by ticker").fetchall()}
        has_pairs=con.execute("select count(*) from information_schema.tables where table_name='company_productivity'").fetchone()[0]
        source_col='source_ticker' if has_pairs else 'ticker'
        for t,day,count,url,source in con.execute(f"select ticker,observed,employees,url,{source_col} from company_employees order by ticker,observed").fetchall():
            profiles[t]['staff'].append([int(day.strftime('%Y%m%d')),count])
            profiles[t]['staffURL']=url
            if t!=source:profiles[t]['staffClass']=source
        if has_pairs:
            for t,years,*pair in con.execute("""select ticker,years,strftime(start_date,'%Y%m%d')::int,
                strftime(end_date,'%Y%m%d')::int,currency,staff_start,staff_end,
                sales_start,sales_end,op_start,op_end,tag_changed from company_productivity order by ticker,years""").fetchall():
                profiles[t].setdefault('pairs',{})[str(years)]=pair
        history=result.setdefault('network',{'h':{},'links':[]})['h']
        attach_company_finance(con,profiles,history,refs,ROOT/'data/company-charts.json.gz',digest,result['asOf'])
        if with_statements:
            attach_statements(ROOT/'data/company-statements.json.gz',digest,result['asOf'],refs,profiles,history)
        update_psr_ranks(rows,market['rows'])
        update_catalog(rows,catalog)
        result['profiles']=profiles
        attach_dcf(con,refs,market['rows'],result['asOf'],ROOT/'data/dcf-filings.json',
                   (market['meta'].get('quoteFetchedAt') or '')[:10])
    if 'profiles' in result:
        counts = {freq:sum(bool(history.get(t,{}).get(freq) or p.get(freq,{}).get('periods'))
                           for t,p in profiles.items()) for freq in ('y','q','s')}
        result['notes']=(f"企業別の決算履歴は通期 {counts['y']:,} 銘柄、四半期 {counts['q']:,} 銘柄、"
                         f"半期 {counts['s']:,} 銘柄。"+notes)
    by_key={m['metric_id']:m for m in catalog}
    for m in metrics:
        entry=by_key[m['metric_id']]
        m.update(finance_count=entry['n'],finance_status=entry['status'],finance_source=entry['source'],finance_method=entry['method'])
    result['axes']=[dict(key=m['metric_id'],label=m['label'],unit=m['unit'],count=m['n'],method=m['method'],source=m['source'],group=m['group_ja'])
                    for m in catalog if m['grain']=='security']
    result['pca']=project_finance(rows)
    attach_leadership(con,result,metrics,ROOT/'data')
    culture=_culture(digest)
    if culture:
        records=culture['rows']
        if records.keys()!=refs.keys() or any(records[t]['cik']!=r['cik'] for t,r in refs.items()):
            raise ValueError('企業風土データと発行体が一致しません。')
        result['culture']=culture
    if con.execute("select count(*) from information_schema.tables where table_name='review_payload'").fetchone()[0]:
        result['reviews']={t:json.loads(raw) for t,raw in con.execute('select ticker,detail from review_payload order by ticker').fetchall()}
    if con.execute("select count(*) from information_schema.tables where table_name='benefit_payload'").fetchone()[0]:
        result['benefits']={t:json.loads(raw) for t,raw in con.execute('select ticker,detail from benefit_payload order by ticker').fetchall()}
    return {'finance':result,'context':context}

def build_dataset(db: Path | None = None, market_path: Path | None = None,
                  descriptions_path: Path | None = None, *, with_statements=True) -> dict:
    """SQLと公開範囲を固定し、非公開の原文・旧スコア等は配信しない。"""
    path=market_path or ROOT / 'data' / 'market.json'
    market=_market(path)
    with closing(database(db or database_path(path))) as con:
        seed = _rows(con, "SELECT * FROM market_explorer_seed ORDER BY seed_id")
        sbi = _rows(con, "SELECT * FROM sbi_symbol_review ORDER BY row_id")
        metrics = _rows(con, "SELECT * FROM metric_coverage ORDER BY metric_id")
        finance=financial_data(con,market,metrics,path,with_statements=with_statements)
    add_descriptions(sbi, descriptions_path or ROOT / "data" / "descriptions.json")
    financials = finance.get("finance", {})
    if market["rows"] and not financials.get("benefits"):
        finance["outlook"] = _outlook_snapshot(path, include_culture=not financials.get("culture"))
    return {
        "seed": seed,
        "sbi": sbi,
        "metrics": metrics,
        "pca": add_projection(seed),
        "market": market,
        **finance,
    }


def encode(data: dict) -> bytes:
    # JSONを静的HTML内に埋め込む場合でもscript要素の途中終了を防ぐ。
    text = json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    return text.replace("<", "\\u003c").encode("utf-8")
