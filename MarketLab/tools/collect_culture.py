"""Fetch the public filing shards indexed in market-sources.json, retaining annual reports only."""
import argparse
import concurrent.futures
import gzip
import hashlib
import html
import json
from pathlib import Path
import re
import tempfile
import time
import urllib.request

import duckdb

ROOT = Path(__file__).resolve().parents[1]


def download(item, cache):
    url = 'https://huggingface.co/datasets/{repo}/resolve/{revision}/{path}'.format(**item)
    for attempt in range(3):
        try:
            sha = hashlib.sha256()
            with tempfile.NamedTemporaryFile(dir=cache, suffix='.parquet', delete=False) as out:
                path = Path(out.name)
                with urllib.request.urlopen(url, timeout=90) as response:
                    while block := response.read(1024 * 1024):
                        sha.update(block)
                        out.write(block)
            if sha.hexdigest() != item['sha256']:
                raise ValueError('corpus checksum mismatch')
            return path
        except (OSError, ValueError) as e:
            path.unlink(missing_ok=True)
            if attempt == 2:
                print('Failed', item['path'], str(e)[:100], flush=True)
                return None
            time.sleep(4 * (attempt+1))


def extract(con, path, cache, wanted, is_sfd):
    if is_sfd:
        query = """select file_stem, parsed_md from read_parquet(?)
            where file_stem in (select unnest(?))"""
    else:
        query = """select accession, d.text from
            (select accession, form_type, unnest(documents) d from read_parquet(?)
            where accession in (select unnest(?)))
            where d.type = form_type and not d.is_binary"""
    cur = con.execute(query, [str(path),list(wanted)])
    hits = 0
    while batch := cur.fetchmany(32):
        for accession, text in batch:
            if not text or len(text)<14000 or not re.fullmatch(r'\d{10}-\d{2}-\d{6}',accession):
                continue
            if is_sfd:
                if accession not in text[:400]:
                    continue
                text = text.replace('**','').replace('<br>', ' ')
            else:
                text = re.sub(r'(?is)<(script|style|ix:header|ix:hidden|noscript)\b.*?</\1\s*>',' ',text)
                text = re.sub(r'(?i)</?(span|b|strong|i|em|font|ix:[a-z]+)\b[^>]*>', '', text)
                text = re.sub(r'<[^>]{1,12000}>', ' ', text)
            clean = ' '.join(html.unescape(text).split())
            if len(clean)<10000:
                continue
            (cache/(accession+'.txt.gz')).write_bytes(gzip.compress(clean.encode(),compresslevel=1))
            hits += 1
    return hits


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('cache', type=Path)
    parser.add_argument('--feed',action='store_true',help='July–December FEED files only')
    parser.add_argument('--offline',action='store_true',help='Process only verified files already cached')
    args = parser.parse_args()
    args.cache.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((ROOT/'data/market-sources.json').read_text(encoding='utf8'))
    db = duckdb.connect(str(ROOT/'data/market_lab.duckdb'),read_only=True)
    wanted = {a:d.strftime('%Y%m%d') for a,d in db.execute(
        """select distinct accession,filed from benefit_disclosures
        where form in ('10-K','20-F','40-F') and corpus=?""",['FEED' if args.feed else 'SFD']).fetchall()}
    db.close()
    con = duckdb.connect(config={'threads':1,'memory_limit':'4GB'})
    files=[]
    for item in manifest:
        f=Path(item['path'])
        if f.stem.isdigit()!=args.feed or (args.cache/(f.stem+'.done')).exists():
            continue
        prefix=f.stem if args.feed else f.stem[7:14].replace('-','')
        count = sum(d.startswith(prefix) for d in wanted.values())
        if count: files.append((count/item['bytes'] if args.feed else count,item))
    files.sort(key=lambda x:-x[0])
    start=time.monotonic()
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        # A previous interruption may have left completed, unprocessed downloads.
        index = {v['bytes']:v for _,v in files}
        recovered={}
        for f in args.cache.glob('tmp*.parquet'):
            item=index.get(f.stat().st_size)
            if item:
                with f.open('rb') as src:
                    if hashlib.file_digest(src,'sha256').hexdigest()==item['sha256']:
                        recovered[item['path']]=f
        def cached(item):
            return recovered.get(item['path']) or (None if args.offline else download(item,args.cache))
        futures={pool.submit(cached,i):i for _,i in files}
        for future in concurrent.futures.as_completed(futures):
            path=future.result()
            if path is None:
                continue
            key=Path(futures[future]['path']).stem
            try:
                n=extract(con,path,args.cache,wanted,not args.feed)
                (args.cache/(key+'.done')).write_text(str(n))
                print(key,n,len(list(args.cache.glob('*.txt.gz'))),round(time.monotonic()-start),flush=True)
            except Exception as error:
                print(key,str(error)[:450],flush=True)
            else:
                path.unlink()
    con.close()


if __name__=='__main__':
    main()
