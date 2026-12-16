"""Refresh a local snapshot. Run from MarketLab with python -m tools.collect_estimates."""
import argparse
from concurrent.futures import ThreadPoolExecutor, wait, FIRST_COMPLETED
from collections import deque
import time
import json
from datetime import datetime, timezone
from urllib.error import HTTPError

from server.estimates import STORE, fetch, read_store


def candidates(scope):
    doc = (STORE.parents[2] / 'MarketAtlas.html').read_text(encoding='utf8')
    data = json.loads(doc.split('id="snapshot">', 1)[1].split('</script>', 1)[0])
    records = list(zip(data['market']['rows'], data['finance']['rows'], strict=True))
    assert all(m['ticker'] == r['ticker'] for m, r in records)
    def has_bridge(pair):
        stock, ref = pair
        b = ref.get('dcf', {})
        return bool('debt' in b and 'cash' in b and b.get('shares') and stock.get('dailyQuote'))
    def order(pair):
        stock, ref = pair
        values = ref['values']
        operating = values.get('operating_margin_pct') is not None
        ready = stock.get('dailyQuote') and ref.get('dcf', {}).get('shares') and operating
        return (not has_bridge(pair), not stock.get('sp500'), not ready, not operating, -(stock.get('cap') or 0))
    return list(dict.fromkeys(pair[0]['ticker'] for pair in sorted(records, key=order)
                              if scope == 'all' or (scope == 'bridge') == has_bridge(pair)))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--limit', type=int, default=6000)
    parser.add_argument('--batch', type=int, choices=range(1, 26), default=12)
    parser.add_argument('--workers', type=int, choices=range(1, 3), default=2)
    parser.add_argument('--scope', choices=('all','bridge','other'), default='all')
    args = parser.parse_args()
    stored = read_store()
    today = datetime.now(timezone.utc).date().isoformat()
    empty_path = STORE.with_name('sales-unavailable.json')
    empty = json.loads(empty_path.read_text(encoding='utf8')) if empty_path.exists() else {}
    empty = {k: v for k,v in empty.items() if v == today}
    tickers = [t for t in candidates(args.scope) if stored.get(t, {}).get('observed') != today
               and t not in empty][:args.limit]
    parts = [tickers[i:i+args.batch] for i in range(0, len(tickers), args.batch)]
    print('Candidates',len(tickers),'batches',len(parts),'cached',len(stored),flush=True)
    failures = i = throttles = 0
    pending = deque(parts)
    resume = 0
    with ThreadPoolExecutor(max_workers=args.workers) as workers:
        tasks = {}
        while tasks or pending:
            while len(tasks)<args.workers and pending and failures<5 and throttles<3:
                if resume > time.time():
                    time.sleep(resume-time.time())
                p = pending.popleft()
                tasks[workers.submit(fetch,p)] = p
            if not tasks:
                break
            future = next(iter(wait(tasks,return_when=FIRST_COMPLETED)[0]))
            batch = tasks.pop(future)
            try:
                result = future.result()
                i += 1
                failures = 0
            except (OSError, ValueError) as exc:
                print('Unavailable',batch[0],str(exc)[:100],flush=True)
                failures += 1
                if isinstance(exc, HTTPError) and exc.code in (401,403):
                    pending.clear()
                if isinstance(exc, HTTPError) and exc.code==429:
                    delay = exc.headers.get('Retry-After','')
                    print('Retry-After',delay,exc.read(240),flush=True)
                    throttles += 1
                    resume = time.time()+max(90*throttles,int(delay) if delay.isdigit() else 0)
                    pending.appendleft(batch)
                continue
            for t, value in result.items():
                if value:
                    stored[t] = value
                    empty.pop(t,None)
                else:
                    empty[t] = today
            temp = STORE.with_suffix('.tmp')
            temp.write_text(json.dumps(stored, sort_keys=True, separators=(',', ':'), allow_nan=False),encoding='utf8')
            temp.replace(STORE)
            temp = empty_path.with_suffix('.tmp')
            temp.write_text(json.dumps(empty,sort_keys=True,separators=(',', ':')),encoding='utf8')
            temp.replace(empty_path)
            if i <= 5 or i % 5 == 0 or i == len(parts):
                print(i, len(parts), 'estimates',len(stored),flush=True)
    print('Completed batches',i,'of',len(parts),'unavailable',len(empty),'stored',len(stored),flush=True)


if __name__ == '__main__':
    main()
