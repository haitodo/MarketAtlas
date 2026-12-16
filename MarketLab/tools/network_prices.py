"""Build extended daily bars from the same v219 file as collect_prices.py. See that file for MIT notice."""
from pathlib import Path
import sys,hashlib,duckdb,zipfile
from collect_prices import ZIP_HASH
cache=Path(sys.argv[1])
src=Path(sys.argv[2])
with src.open('rb') as f:assert hashlib.file_digest(f,'sha256').hexdigest()==ZIP_HASH
db=duckdb.connect()
db.execute("set threads=4;set memory_limit='2GB'")
db.execute(f"attach '{(cache/'before.duckdb').as_posix()}' as old (read_only)")
tickers=[s for s, in db.execute("select distinct ticker from old.finance_daily order by 1").fetchall()]
f=cache/'bars_ordered.csv'
if not f.exists():
    with zipfile.ZipFile(src) as z, f.with_suffix('.tmp').open('wb') as out:
        for t in tickers:
            sym=t.replace('.','-')
            import operator
            raw=z.read(f'{sym[0]}/{sym}.csv').splitlines()
            cols=raw[0].decode().split(',')
            order=operator.itemgetter(*(cols.index(s) for s in 'close open high low volume timestamp'.split()))
            lines=[b','.join(order(v)) for line in raw[1:] if len(v:=line.split(b','))==6]
            if lines:
                p=t.encode()+b','
                out.write(p+(b'\n'+p).join(lines)+b'\n')
    f.with_suffix('.tmp').replace(f)
print('bytes',f.stat().st_size,flush=True)
db.execute(f"""copy (with raw as (
select ticker,date '1970-01-01'+floor(ts/86400)::int as date,open::float as open,high::float as high,low::float as low,close::float as close,volume
from read_csv('{f.as_posix()}',header=false,columns={{'ticker':'varchar','close':'double','open':'double','high':'double','low':'double','volume':'bigint','ts':'bigint'}},ignore_errors=true)
where ts between 1262304000 and 1765324799 and volume>=0 and low>0 and least(open,close)>=low and greatest(open,close)<=high and isfinite(high))
select * from raw where date < date '2025-12-10' and isodow(date)<=5
qualify count(*) over(partition by ticker,date)=1 order by ticker,date)
to '{(cache/'extended.parquet').as_posix()}' (format parquet,compression zstd)""")
print(db.execute(f"select count(*),count(distinct ticker),min(date),max(date) from '{(cache/'extended.parquet').as_posix()}'").fetchall())
