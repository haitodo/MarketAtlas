"""Local policy. No endpoint accepts URLs, paths, or executable configuration."""
import json
from pathlib import Path
from string import Formatter
from urllib.parse import urlsplit

CONFIG = Path(__file__).resolve().parents[1] / 'data' / 'operations.json'
DEFAULTS = {
    'directory': 'https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqtraded.txt',
    'manifest': 'https://raw.githubusercontent.com/zyhe16/top-us-stock-tickers/main/data/v2/manifest.json',
    'screener': 'https://raw.githubusercontent.com/zyhe16/top-us-stock-tickers/main/data/v2/tickers.csv',
    'nasdaq': 'https://api.nasdaq.com/api/screener/stocks?tableonly=true&limit=25000&download=true',
    'issuers': 'https://www.sec.gov/files/company_tickers_exchange.json',
    'issuersSimple': 'https://www.sec.gov/files/company_tickers.json',
    'sec': 'https://data.sec.gov/{path}',
    'spark': 'https://query1.finance.yahoo.com/v7/finance/spark?symbols=SPY,{symbols}&range={range}&interval=1d',
    'chart': 'https://query2.finance.yahoo.com/v8/finance/chart/{symbol}?range={range}&interval=1d',
    'estimates': 'https://yfin-h.tigzig.com/v1/get-estimates/?tickers={symbols}',
    'trend': 'https://query1.finance.yahoo.com/v10/finance/quoteSummary/{symbol}?modules=earningsTrend',
}
KINDS = ('directory', 'quotes', 'earnings', 'estimates')
INTERVAL = dict(directory=7, quotes=1, earnings=1, estimates=7)


def policy(path=CONFIG):
    cfg = json.loads(path.read_text(encoding='utf-8-sig')) if path.is_file() else {}
    if not isinstance(cfg, dict) or set(cfg) - {'urls','csv','columns','backupFolder','intervalDays','auto','minFreeMB'}:
        raise ValueError('operations.json の項目を確認してください。')
    for k in ('urls','csv','columns','intervalDays'):
        if not isinstance(cfg.get(k,{}),dict):
            raise ValueError(k+' の設定が不正です。')
    if type(cfg.get('auto',False)) is not bool or type(cfg.get('minFreeMB',256)) is not int or cfg.get('minFreeMB',256)<1:
        raise ValueError('auto または minFreeMB を確認してください。')
    for kind, days in cfg.get('intervalDays',{}).items():
        if kind not in KINDS or type(days) is not int or not 1 <= days <= 365:
            raise ValueError('更新間隔は1〜365日です。')
    for name,template in cfg.get('urls',{}).items():
        if name not in DEFAULTS:
            raise ValueError('配信元名が不正です。')
        check_url(template,DEFAULTS[name])
    for kind,url in cfg.get('csv',{}).items():
        if kind not in KINDS:
            raise ValueError('CSV配信元が不正です。')
        check_url(url,'')
    for kind,fields in cfg.get('columns',{}).items():
        if kind not in (*KINDS, 'caps') or not isinstance(fields,dict) or not all(isinstance(x,str) and x for x in fields.values()):
            raise ValueError('CSV列名の設定が不正です。')
    folder=cfg.get('backupFolder')
    if folder is not None and (not isinstance(folder,str) or not Path(folder).is_absolute()):
        raise ValueError('複製先は絶対パスで設定してください。')
    return cfg


def check_url(text, default):
    fields=lambda s:{k for _,k,fmt,conv in Formatter().parse(s) if k is not None and not (fmt or conv)}
    if not isinstance(text,str) or fields(text)!=fields(default) or any(fmt or conv for _,_,fmt,conv in Formatter().parse(text)):
        raise ValueError('URLの置換項目を確認してください。')
    parts=urlsplit(text)
    if parts.scheme!='https' or not parts.hostname or parts.username or '{' in parts.netloc:
        raise ValueError('配信元にはHTTPSのURLが必要です。')


def endpoint(name, **options):
    return policy().get('urls',{}).get(name,DEFAULTS[name]).format(**options)
