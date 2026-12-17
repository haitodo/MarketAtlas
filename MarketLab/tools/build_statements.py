"""Build a reproducible, gap-only supplement for the Dec 14 statement snapshot."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from datetime import date
from functools import cache
import gzip
import hashlib
import json
import math
from pathlib import Path
import re

from .collect_statements import BANKS, NEW_SYMBOLS, fdic, overview
from .statement_facts import AS_OF, ISSUER_TOTAL, reduce_file

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
FIELDS = ('revenue', 'opinc', 'fcf', 'capex', 'netinccmn')


def bank_reports(doc, ticker):
    """FDIC call reports are in USD thousands, cumulative from January 1."""
    rows = []
    prior = None
    for item in sorted(doc['data'], key=lambda item:item['data']['REPDTE']):
        r = item['data']
        if r['CERT'] != BANKS[ticker]:
            raise ValueError('FDIC certificate mismatch')
        end = r['REPDTE']
        if end > AS_OF.replace('-','') or end < '20090101':
            continue
        if r['NIM'] != r['INTINC']-r['EINTEXP']:
            raise ValueError('FDIC net interest mismatch')
        sales = r['NIM']+r['NONII']
        def statement(freq, amount, net):
            rows.append([freq,'USD',int(end),[[amount/1000,'fdic'],None,None,None,[net/1000,'fdic']]])
        # NBN's fiscal year ends in June. Its December cumulative is not an FY.
        if end.endswith('1231') and ticker!='NBN':
            statement('y',sales,r['NETINC'])
        start = end.endswith('0331')
        if start or (prior and 80 <= day_key(end)-day_key(prior['REPDTE']) <= 100):
            revenue = sales if start else sales-prior['NIM']-prior['NONII']
            profit = r['NETINC'] if start else r['NETINC']-prior['NETINC']
            if profit == r['NETINCQ'] and (start or r['NONIIQ']==r['NONII']-prior['NONII']):
                statement('q',revenue,profit)
        prior = r
    return rows


def submission(files, cik, ticker):
    """Provide a direct filing link even when no regular statement can be plotted."""
    if not cik or 'submissions' not in files:
        return None
    doc = json.loads(files['submissions'])
    if int(doc['cik']) != int(cik) or (ticker in NEW_SYMBOLS and ticker not in doc['tickers']):
        return None
    recent = doc['filings']['recent']
    for group in (('10-Q','10-K','40-F','20-F','N-CSR','N-CSRS'),('20FR12B','424B4','S-1','F-1','N-2','6-K')):
        for form, filed, day, acc in zip(*(recent[k] for k in ('form','filingDate','reportDate','accessionNumber')),strict=True):
            if form.removesuffix('/A') in group and day <= filed <= AS_OF:
                return [form, filed, acc]


def initial_result(cache, cik, filing):
    """Keep a short inception period separate from normal quarters and full years."""
    path = cache/'sec'/f'{cik}.gz'
    if not filing or filing[0] not in ('10-Q','10-K') or not path.exists():
        return None
    with gzip.open(path) as stream:
        doc = json.load(stream)
    if int(doc.get('cik') or 0) != int(cik):
        return None
    facts = doc.get('facts',{}).get('us-gaap',{}).get('NetIncomeLoss',{})
    items = {(item['start'],item['end'],item['val']) for item in facts.get('units',{}).get('USD',[])
             if item['accn']==filing[2] and item.get('start') and item['end'] <= item['filed'] <= AS_OF}
    if len(items)==1:
        start,end,net = items.pop()
        days = (date.fromisoformat(end)-date.fromisoformat(start)).days+1
        if 0 < days < (74 if filing[0]=='10-Q' else 349):
            return [start,end,net]


def fund_assets(cache, cik):
    """Keep per-share NAV from shareholder reports outside of the income series."""
    path = cache/'sec'/f'{cik}.gz'
    if not path.is_file():
        return []
    with gzip.open(path) as stream:
        doc = json.load(stream)
    if int(doc.get('cik') or 0) != int(cik):
        return []
    facts = doc.get('facts',{}).get('us-gaap',{}).get('NetAssetValuePerShare',{})
    values = {}
    for fact in sorted(facts.get('units',{}).get('USD/shares',[]), key=lambda f:f['filed']):
        if (fact['form'].removesuffix('/A') in ('N-CSR','N-CSRS')
                and '2009-01-01' <= fact['end'] <= fact['filed'] <= AS_OF
                and math.isfinite(fact['val'])):
            values[fact['end']] = [fact['val'],fact['accn']]
    return [[day,*values[day]] for day in sorted(values)]


def company_name(value):
    # Ignore only security descriptions and legal suffixes, never fuzzy-match tickers.
    name = re.split(r' - | common (?:stock|shares)| ordinary shares| american depositary| class [ab]\b',
                    value.casefold())[0]
    words = re.findall('[a-z0-9]+', name)
    while words and words[-1] in ('the', 'inc', 'corp', 'co', 'ltd', 'limited', 'plc',
                                    'corporation', 'incorporated', 'company', 'publ'):
        words.pop()
    return ''.join(words)


def read_overview(raw, freq, ref, stock):
    """Read only dated overview columns, not the TTM column or issuer estimates."""
    ticker = ref['ticker']
    title = re.search(r'<title>(.+?) \(([^()]+)\) Financials Overview', raw)
    code = re.search(r'topic:"financials",ticker:"([^"]+)"', raw)
    if not title or not code or any(s.replace('-', '.') != ticker.replace('-', '.') for s in (title[2], code[1])):
        raise ValueError('ticker')
    issuer = re.search(r'nameFull:"([^"]+)"', raw)
    cik = re.search(r'\bcik:"(\d+)"', raw)
    if cik and ref['cik']:
        if int(cik[1]) != int(ref['cik']):
            raise ValueError('cik')
    else:
        names = {company_name(v) for v in (ref['issuer'], stock['name']) if v}
        if not issuer or company_name(issuer[1]) not in names - {''}:
            raise ValueError('name')
    period = re.search(r'overviewPeriods:\{datekey:(\[[^\]]+\]),fiscalYear:\[[^\]]+\],fiscalQuarter:(\[[^\]]+\])', raw)
    info = re.search(r'details:\{source:"spg",currency:"([A-Z]{3})"', raw)
    update = re.search(r'lastUpdated:"(\d{4}-\d\d-\d\d)",lastChecked:', raw)
    if not period or not info or not update:
        raise ValueError('metadata')
    currency = info[1]
    days, labels = (json.loads(x) for x in period.groups())
    if len(days) != len(labels) or days != sorted(set(days), reverse=True):
        raise ValueError('dates')
    labeled = set(labels) - {None}
    if freq == 'q' and labeled and labeled <= {'H1','H2'}:
        freq = 's'
    if freq == 'q' and not labeled <= {'Q1','Q2','Q3','Q4'}:
        raise ValueError('frequency')
    if freq == 'y' and (len(days) > 6 or len({q for d,q in zip(days,labels) if d<=update[1]}) > 1):
        raise ValueError('annual')
    columns = {}
    for block in re.findall(r',data:\{([^{}]+)\},ttm:', raw):
        for field in FIELDS:
            match = re.search(r'(?:^|,)' + field + r':(\[[^]]+\])', block)
            if match:
                values = json.loads(re.sub(r'(?<!\d)\.(\d)', r'0.\1', match[1]))
                if len(values) != len(days) or field in columns:
                    raise ValueError('columns')
                columns[field] = values
    if not columns:
        raise ValueError('empty')
    rows = []
    for i, day in enumerate(days):
        if freq!='y' and not labels[i]:
            continue
        end = date.fromisoformat(day)
        if not '2009-01-01' <= day <= update[1] or update[1] > AS_OF:
            continue
        # A semiannual reporter may have a shorter initial fiscal period. Do not
        # label it as a regular period when two ends are too close.
        if i+1 < len(days) and (end-date.fromisoformat(days[i+1])).days < {'y':335,'q':70,'s':150}[freq]:
            continue
        fields = []
        for key in FIELDS:
            amount = columns[key][i] if key in columns else None
            if amount is None or not math.isfinite(amount) or (key == 'capex' and amount > 0):
                fields.append(None)
            else:
                fields.append([round(amount / (-1e6 if key == 'capex' else 1e6), 8), 'overview'])
        rows.append([freq, currency, int(day.replace('-', '')), fields])
    return rows, update[1]


def read_yahoo(doc, ticker):
    """Only financial statement observations with a matching security and duration."""
    fields = ('TotalRevenue','OperatingIncome','FreeCashFlow','CapitalExpenditure','NetIncome')
    types = {prefix+field:(freq, period, i) for i,field in enumerate(fields)
             for prefix,freq,period in [('annual','y','12M'),('quarterly','q','3M'),('semiAnnual','s','6M')]}
    result = defaultdict(lambda: [None]*5)
    for series in doc.get('timeseries',{}).get('result') or ():
        meta = series['meta']
        if meta['symbol'] != [ticker.replace('.', '-')]:
            raise ValueError('symbol')
        kind, = meta['type']
        operating = kind.endswith('OperatingRevenue')
        key = kind.replace('OperatingRevenue','TotalRevenue')
        if key not in types:
            continue
        freq, duration, index = types[key]
        for row in series.get(kind, ()):
            if not row or row.get('periodType') != duration:
                continue
            day, currency = row['asOfDate'], row.get('currencyCode')
            value = row.get('reportedValue', {}).get('raw')
            if not currency or not re.fullmatch('[A-Z]{3}',currency) or value is None or not math.isfinite(value):
                continue
            if not '2009-01-01' <= day <= AS_OF or (index==3 and value>0):
                continue
            stamp = int(date.fromisoformat(day).strftime('%Y%m%d'))
            result[freq,currency,stamp][index] = [round(value/(-1e6 if index==3 else 1e6),8),
                                                  'operating' if operating else 'yahoo']
    return [[*key, values] for key,values in sorted(result.items())]


def add_operating_revenue(reports, operating):
    """An operating revenue value needs the same issuer's matching income statement."""
    sales = {(f,c,d):v[0] for f,c,d,v in operating}
    for freq, currency, stamp, fields in reports:
        sale = sales.get((freq,currency,stamp))
        if sale and not fields[0] and (fields[1] or fields[4]):
            fields[0] = sale


def existing(history, profile, freq, currency):
    if currency == 'USD' and freq in ('y', 'q'):
        return history.get(freq, [])
    panel = profile.get(freq)
    return panel['periods'] if panel and panel['currency'] == currency else []


@cache
def day_key(stamp):
    return date.fromisoformat(str(stamp)).toordinal()


def conflicting_scope(line, fields):
    # An acquired business and the former SPAC can share both a ticker and
    # a fiscal year end. Do not splice one company's sales into the other's loss.
    for index in (0, 1, 4):
        if line[index] is None or fields[index] is None:
            continue
        new, old = fields[index][0], line[index]
        if abs(new-old) > max(.001, .1*max(abs(new),abs(old))):
            return True
    return False


def confirmed_revenue(inputs, evidence, history, profile):
    """Independently check the issuer and scope when vendors classify expenses differently."""
    earnings = set()
    for freq,unit,stamp,fields in inputs:
        net = fields[4]
        if (freq=='y' and net and net[0] and
                evidence.get(net[1], [None])[0] in ('10-K','20-F','40-F')):
            earnings.add((unit, stamp, net[0]))
    confirmed = set()
    for freq,unit,stamp,fields in inputs:
        sales,op,_,_,net = fields
        if (freq!='y' or not sales or sales[1]!='operating' or not net or not net[0]
                or net[1]!='yahoo' or not op or sales[0]<0):
            continue
        quarters = [q for q in existing(history,profile,'q',unit)
                    if 0 <= day_key(stamp)-day_key(q[0]) < 335 and q[1] is not None]
        if any(q[1]>sales[0] for q in quarters):
            continue
        # Foreign issuers may publish four quarterly results without a
        # machine-readable annual income statement.
        summed = (len(quarters)==4 and quarters[-1][0]==stamp and
                  all(74<=day_key(b[0])-day_key(a[0])<=105 for a,b in zip(quarters,quarters[1:])) and
                  abs(sum(q[1] for q in quarters)-sales[0])<.000001)
        if (unit,stamp,net[0]) in earnings or summed:
            confirmed.add((unit,stamp,sales[0],net[0]))
    return confirmed


def fill(history, profile, inputs, exclusions, confirmed=()):
    """Keep only new figures, with a source mask for each combination of filings."""
    chosen = {}
    # Only one non-USD series per frequency fits the existing profile format.
    for freq in ('y', 'q', 's'):
        options = defaultdict(list)
        for key, unit, stamp, fields in inputs:
            if key != freq or (unit == 'USD' and freq != 's'):
                continue
            if fields[0] or fields[1] or fields[4]:
                options[unit].append(stamp)
        if profile.get(freq):
            chosen[freq] = profile[freq]['currency']
        elif options:
            chosen[freq] = max(options, key=lambda u:(max(options[u]),len(options[u])))
    additions = defaultdict(dict)
    dates = {}
    for freq, unit, stamp, fields in inputs:
        if (freq == 's' or unit != 'USD') and unit != chosen.get(freq):
            continue
        if stamp in exclusions.get(freq, []):
            continue
        key = freq + unit
        if key not in dates:
            dates[key] = {p[0]: p[1:6] for p in existing(history, profile, freq, unit)}
        series = dates[key]
        if stamp not in series:
            if not any(fields[i] for i in (0, 1, 4)):
                continue
            # Do not double-count a 52/53-week end rounded to the nearest month
            # by the original data provider, or add overlapping fiscal periods.
            day = day_key(stamp)
            interval = {'y':320,'q':65,'s':145}[freq]
            if any(abs(day-day_key(d)) < interval for d in series):
                continue
            series[stamp] = [None]*5
        line = series[stamp]
        if conflicting_scope(line, fields):
            # Only sales can be added here. Both net incomes must match
            # exactly. Never replace the issuer's own operating result.
            if (freq!='y' or line[0] is not None or not fields[0] or not fields[4]
                    or fields[0][1]!='operating' or line[4]!=fields[4][0]
                    or (unit,stamp,fields[0][0],line[4]) not in confirmed):
                continue
            fields = [fields[0], None, None, None, None]
        for i, field in enumerate(fields):
            if not field or line[i] is not None:
                continue
            # Avoid combining two different capex definitions in one row.
            if i in (2, 3):
                j = 5-i
                if line[j] is not None and (not fields[j] or abs(line[j]-fields[j][0]) > .00051):
                    continue
            value, *sources = field
            amounts, refs = additions[key].setdefault(stamp, ([None]*5, Counter()))
            line[i] = amounts[i] = value
            refs[tuple(sources)] |= 1 << i
    return {key: [[day, *values, [[mask,*source] for source,mask in refs.items()]]
                  for day,(values,refs) in sorted(periods.items())]
            for key,periods in sorted(additions.items()) if periods}


def staff_pairs(history, profile, ref, series, inputs, tags):
    """Only pair dated headcounts with two matching statements from one source."""
    staff = dict(profile['staff'])
    if len(staff) < 2 or not any(k.startswith('y') for k in series):
        return {}
    annual = {'USD': history.get('y', [])}
    if 'y' in profile:
        annual[profile['y']['currency']] = profile['y']['periods']
    preferred = next((p[2] for p in profile.get('pairs',{}).values()), 'USD')
    ends = [(rows[-1][0], unit == preferred, unit) for unit,rows in annual.items() if rows]
    ends.extend((rows[-1][0], name[1:] == preferred, name[1:]) for name,rows in series.items() if name[0]=='y')
    end, _, unit = max(ends)
    if end < 20250614 or not staff.get(end) or (ref['end'] and ref['form']!='10-Q'
                                               and int(ref['end'].replace('-','')) > end//100):
        return {}
    additions = {r[0]:r[1:3] for r in series.get('y'+unit, [])}
    chart = {r[0]:r[1:3] for r in annual.get(unit, [])}
    for day, fields in additions.items():
        row = chart.setdefault(day, [None,None])
        for i, value in enumerate(fields):
            if value is not None:
                row[i] = value

    def origins(day, index):
        value = chart[day][index]
        result = set()
        for freq, currency, stamp, fields in inputs:
            if freq!='y' or unit!=currency or stamp!=day or not fields[index]:
                continue
            amount, source, *_ = fields[index]
            if value is not None and abs(amount-value) <= .00051:
                result.add(source if source in ('overview','yahoo','operating','fdic') else 'sec')
        return result

    pairs = {}
    for years in (1,3,5):
        previous = profile.get('pairs',{}).get(str(years))
        if previous and previous[1]==end:
            continue
        starts = [d for d in chart if abs(day_key(end)-day_key(d)-365.2425*years) <= 20]
        if len(starts)!=1 or not staff.get(starts[0]):
            continue
        start, = starts
        if start not in additions and end not in additions:
            continue
        amounts = []
        changed = False
        for index in (0,1):
            common = origins(start,index) & origins(end,index)
            if index==0 and common=={'sec'}:
                changed = tags.get(unit+str(start)) != tags.get(unit+str(end))
            amounts.extend(round(chart[d][index]*1e6, 3) if common else None for d in (start,end))
        if any(v is not None for v in amounts):
            pairs[str(years)] = [start,end,unit,staff[start],staff[end],*amounts,changed]
    return pairs


def reduced_name(cik):
    return f'{cik}-{ISSUER_TOTAL[cik]}.gz' if cik in ISSUER_TOTAL else f'{cik}.gz'


def reduce_all(cache, records):
    reduced = cache/'reduced-v2'
    reduced.mkdir(exist_ok=True)
    downloaded = {p.name for p in (cache/'sec').glob('*.gz')}
    processed = {p.name for p in reduced.glob('*.gz')}
    jobs = {}
    for stock, ref in records:
        cik = ref['cik'] or NEW_SYMBOLS.get(ref['ticker'])
        if not cik:
            continue
        source = cache/'sec'/(cik+'.gz')
        dest = reduced/reduced_name(cik)
        if source.name in downloaded and dest.name not in processed:
            jobs[source] = (source, dest, stock['sector']=='Finance')
    print('Extracting SEC filings', len(jobs), flush=True)
    if jobs:
        with ProcessPoolExecutor(max_workers=4) as pool:
            for i, _ in enumerate(pool.map(reduce_file, jobs.values(), chunksize=8), 1):
                if i % 500 == 0:
                    print(i, flush=True)
    return reduced


def cached_statements(records, cache, reduced):
    """Read ahead on Windows while keeping file selection and merge order stable."""
    folders = ('submissions',reduced.name,'overview','yahoo','operating','fdic')
    available = {p for folder in folders for p in (cache/folder).glob('*.gz')}

    def read(record):
        stock, ref = record
        t = ref['ticker']
        cik = ref['cik'] or NEW_SYMBOLS.get(t)
        paths = {
            'submissions':cache/'submissions'/f'{cik}.gz', 'facts':reduced/reduced_name(cik),
            'fdic':cache/'fdic'/f'{t}.gz', 'y':cache/'overview'/f'y-{t}.gz',
            'q':cache/'overview'/f'q-{t}.gz', 'yahoo':cache/'yahoo'/f'stock-{t}.gz',
            'operating':cache/'operating'/f'stock-{t}.gz',
        }
        return stock, ref, {key:gzip.decompress(p.read_bytes()) for key,p in paths.items() if p in available}

    with ThreadPoolExecutor(max_workers=6) as pool:
        yield from pool.map(read, records, buffersize=32)


def build(snapshot, cache, output):
    data = json.loads(snapshot.read_bytes())
    fin = data['finance']
    if fin['asOf'] != AS_OF or any('statementSources' in p for p in fin['profiles'].values()):
        raise ValueError('Expected an unaugmented snapshot for ' + AS_OF)
    market = (DATA/'market.json').read_bytes()
    records = list(zip(json.loads(market)['rows'], fin['rows'], strict=True))
    reduced = reduce_all(cache, records)
    reviewed = json.loads((DATA/'company-reports.json').read_bytes())
    zero_sales = json.loads((DATA/'company-zero-sales.json').read_bytes())
    stats = Counter()
    results = {}
    exceptions = []
    for stock, ref, files in cached_statements(records,cache,reduced):
        t = ref['ticker']
        assert t == stock['ticker']
        if t == 'UPC':
            continue
        profile = fin['profiles'][t]
        chart = fin['network']['h'].get(t, {})
        inputs, evidence, tags = [], {}, {}
        cik = ref['cik'] or NEW_SYMBOLS.get(t)
        filing = submission(files,cik,t)
        if 'facts' in files and (ref['cik'] or filing):
            inputs, evidence, tags = json.loads(files['facts'])
        if t in BANKS and not ref['cik'] and 'fdic' in files:
            inputs.extend(bank_reports(json.loads(files['fdic']),t))
        summary = {}
        transition = reviewed.get(t,{}).get('vendorAfter',0)
        for freq in ('y','q'):
            if freq in files:
                try:
                    raw = files[freq].decode()
                    rows, updated = read_overview(raw, freq, {**ref,'cik':cik}, stock)
                    rows = [row for row in rows if row[2]>transition]
                    if rows:
                        inputs.extend(rows)
                        summary[rows[0][0]] = [overview(t,freq), updated]
                    else:
                        exceptions.append((t, freq, 'period'))
                except ValueError as error:
                    exceptions.append((t, freq, str(error)))
        # Six-month YTD statements filed by quarterly reporters are not a
        # separate series of H1/H2 results.
        inputs = [row for row in inputs if row[0]!='s' or
                  any(v and v[1]=='overview' for v in row[3])]
        if 'yahoo' in files:
            try:
                reports = read_yahoo(json.loads(files['yahoo']), t)
                if 'operating' in files and t not in reviewed:
                    add_operating_revenue(reports,read_yahoo(json.loads(files['operating']),t))
                inputs.extend(row for row in reports if row[2]>transition)
            except ValueError as error:
                exceptions.append((t,'yahoo',str(error)))
        zero = zero_sales.get(t)
        if (zero and zero['cik']==ref['cik'] and zero['accession'] in (ref['url'] or '')
                and str(zero['end'])[:6]==ref['end'].replace('-', '')):
            unit = profile['y']['currency'] if 'y' in profile else 'USD'
            if any(row[0]==zero['end'] and row[1] is None for row in existing(chart,profile,'y',unit)):
                inputs.insert(0, ['y', unit, zero['end'], [[0,zero['accession']],None,None,None,None]])
        confirmed = confirmed_revenue(inputs,evidence,chart,profile)
        series = fill(chart, profile, inputs, reviewed.get(t, {}).get('exclude', {}), confirmed)
        if series or filing:
            results[t] = {'cik':ref['cik'], 'series':series}
            if filing:
                results[t]['submission'] = filing
                if not ref['cik']:
                    results[t]['statementCik'] = cik
                if filing[0].startswith('N-CSR'):
                    assets = fund_assets(cache,cik)
                    if assets:
                        results[t]['fundAssets'] = assets
                if not any(s.startswith('y') for s in series) and not chart.get('y') and not profile.get('y'):
                    initial = initial_result(cache,cik,filing)
                    if initial:
                        results[t]['initial'] = initial
            if t in BANKS and any(src[1]=='fdic' for periods in series.values() for row in periods for src in row[6]):
                results[t]['fdic'] = fdic(BANKS[t])
            pairs = staff_pairs(chart,profile,ref,series,inputs,tags)
            if pairs:
                results[t]['pairs'] = pairs
            if zero and any(day==zero['end'] and sales==0 and [1,zero['accession']] in src
                            for key,lines in series.items() if key.startswith('y')
                            for day,sales,*_,src in lines):
                results[t]['zeroSales'] = [zero['end'],zero['quote']]
            for name, lines in series.items():
                stats[name[0]] += len(lines)
                if name[0]=='y' and ref['form'] in (None, '10-Q'):
                    for _, source, *_ in lines[-1][6]:
                        if source in evidence:
                            results[t].setdefault('filings', {})[source] = evidence[source]
                if any('overview' in group[1:] for row in lines for group in row[6]):
                    results[t].setdefault('overview', {})[name[0]] = summary[name[0]]
    bundle = {'asOf':AS_OF,'market':hashlib.sha256(market).hexdigest(),'rows':results}
    print(len(results), 'tickers', stats, 'skipped', Counter(row[2] for row in exceptions))
    (cache/'exceptions.json').write_text(json.dumps(exceptions),'utf8')
    output.write_bytes(gzip.compress(json.dumps(bundle,separators=(',',':'),allow_nan=False).encode(),
                                     compresslevel=6, mtime=0))


if __name__=='__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('snapshot',type=Path)
    parser.add_argument('cache',type=Path)
    parser.add_argument('--output',type=Path,default=DATA/'company-statements.json.gz')
    args = parser.parse_args()
    build(args.snapshot,args.cache,args.output)
