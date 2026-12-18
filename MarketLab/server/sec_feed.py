"""Read the SEC's public EDGAR JSON APIs only. No quotes, cookies or credentials."""
from datetime import date, timedelta
import gzip
import json
import os
import re
import threading
from .config import endpoint
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from tools.statement_facts import ANNUAL

REGULAR = ANNUAL | {'10-Q'}
FORMS = REGULAR | {'8-K', '6-K'}
ACCESSION = re.compile(r'\d{10}-\d{2}-\d{6}')


class Throttled(Exception):
    pass


class Interrupted(Exception):
    pass


class Edgar:
    """One shared gate for all workers, including retries and pagination."""
    def __init__(self, stop):
        self.stop = stop
        self.gate = threading.Lock()
        self.next = 0.
        self.agent = os.environ.get('SEC_USER_AGENT') or 'MarketAtlas/1.0 (personal investment research, SEC financial statements)'

    def get(self, path):
        req = Request(endpoint('sec',path=path), headers={
            'User-Agent': self.agent, 'Accept-Encoding': 'gzip', 'Accept': 'application/json'})
        for attempt in range(3):
            with self.gate:
                if self.stop.wait(max(0, self.next - time.monotonic())):
                    raise Interrupted()
                # SEC permits up to 10 requests per second across all endpoints.
                self.next = time.monotonic() + .18
            try:
                with urlopen(req, timeout=25) as response:
                    data = response.read()
                if data.startswith(b'\x1f\x8b'):
                    data = gzip.decompress(data)
                return json.loads(data)
            except HTTPError as exc:
                if exc.code in (403, 429):
                    self.stop.set()
                    retry = exc.headers.get('Retry-After', '')
                    raise Throttled(exc.code, int(retry) if retry.isdigit() else 600) from exc
                if exc.code < 500 or attempt == 2:
                    raise
            except (OSError, ValueError, EOFError):
                if attempt == 2:
                    raise
            if self.stop.wait(2 ** attempt):
                raise Interrupted()


def issuers(data):
    """One request per issuer, including multiple listed share classes."""
    fin = data['finance']
    targets = {}
    missing = []
    for ref, stock in zip(fin['rows'], data['market']['rows'], strict=True):
        t, cik = ref['ticker'], ref['cik']
        if stock['ticker'] != t:
            raise ValueError('市場名簿と決算の銘柄が一致しません。')
        if not cik or not re.fullmatch(r'\d{10}', cik):
            missing.append(t)
            continue
        item = targets.setdefault(cik, {'symbols': [], 'cap': 0, 'financial': False, 'ends': {}})
        item['cap'] = max(item['cap'], stock.get('cap') or 0)
        item['symbols'].append(t)
        item['financial'] |= stock.get('sector') in ('Finance', 'Financials', 'Financial Services')
        chart = fin['network']['h'].get(t, {})
        profile = fin['profiles'][t]
        for freq in ('y', 'q', 's'):
            days = [s[-1][0] for s in [chart.get(freq), profile.get(freq, {}).get('periods')] if s]
            last = date.fromisoformat(str(max(days))).isoformat() if days else ''
            # A historical chart can already include this period even though
            # the cross-section has only a 10-Q and no annual statement.
            if freq == 'y' and ref.get('form') in (None, '10-Q'):
                last = ''
            item['ends'][freq] = min(item['ends'].get(freq, last), last)
    return targets, missing


def verify(doc, cik):
    if not isinstance(doc, dict) or int(doc.get('cik') or 0) != int(cik):
        raise ValueError('発行体番号不一致')


def filings(client, cik, target, base):
    """Use actual filing dates, not an estimated earnings calendar or a 90-day cutoff."""
    doc = client.get(f'submissions/CIK{cik}.json')
    verify(doc, cik)
    history = doc['filings']
    chunks = [history['recent']]
    for page in history.get('files', []):
        if page['filingTo'] >= base and re.fullmatch(r'CIK' + cik + r'-submissions-\d+\.json', page['name']):
            chunks.append(client.get('submissions/' + page['name']))
    found = {}
    # Include a previously announced quarter whose regular report had not
    # arrived at the original cutoff (often the case for December earnings).
    last_regular = max((chunk['filingDate'][i] for chunk in chunks
                        for i, f in enumerate(chunk['form']) if f in REGULAR), default='')
    amended = {(raw[:-2], chunk['reportDate'][i]) for chunk in chunks
               for i, raw in enumerate(chunk['form']) if raw.endswith('/A') and chunk['filingDate'][i] >= base}
    cutoff = date.fromisoformat(base)
    for chunk in chunks:
        for i, raw in enumerate(chunk['form']):
            form = raw.removesuffix('/A')
            if form not in FORMS:
                continue
            filed, end = chunk['filingDate'][i], chunk['reportDate'][i]
            if form == '8-K' and '2.02' not in (chunk['items'][i] or '').replace(' ', '').split(','):
                continue
            if form == '6-K' and not chunk['isXBRL'][i]:
                continue  # Foreign issuers also publish many unrelated notices on 6-K.
            if filed < base and form == '8-K':
                if filed <= last_regular or filed < (cutoff-timedelta(days=90)).isoformat():
                    continue
            elif filed < base and (raw, end) not in amended:
                # Repair recent gaps in the original fixed snapshot too.
                if form not in REGULAR or not end or filed < (cutoff-timedelta(days=400)).isoformat():
                    continue
                previous = target['ends']['q' if form == '10-Q' else 'y']
                if previous and (date.fromisoformat(end) - date.fromisoformat(previous)).days <= 16:
                    continue
            acc = chunk['accessionNumber'][i]
            if ACCESSION.fullmatch(acc):
                found[acc] = [date.fromisoformat(filed).isoformat(), raw, end]
    return found


def waiting_for(selected, reports):
    # An 8-K can consist of an XBRL cover page plus untagged exhibits. A
    # periodic filing may also appear in submissions before Company Facts.
    # A derived Q4 alone does not cover a 10-K. A newer quarterly
    # statement also cannot close a pending full year (or vice versa).
    covered = set()
    latest = {'y':'', 'q':'', '8-K':''}
    for r in reports:
        form = r['form'].removesuffix('/A')
        if form in REGULAR:
            freq = 'q' if form == '10-Q' else 'y'
            if r['freq'] != freq:
                continue
            latest[freq] = max(latest[freq], r['filed'])
            latest['8-K'] = max(latest['8-K'], r['filed'])
        covered.add(r['acc'])
    waiting = []
    for acc, (filed, form, _) in selected.items():
        if acc in covered or form not in REGULAR | {'8-K'}:
            continue
        freq = 'y' if form in ANNUAL else 'q' if form == '10-Q' else '8-K'
        if filed > latest[freq]:
            waiting.append([filed, form, acc])
    return sorted(waiting, reverse=True)[:1]


def check(client, cik, target, base, previous):
    from .sec_facts import statements
    selected = filings(client, cik, target, base)
    if not selected:
        return previous or {}
    if previous and selected == previous.get('filings') and not previous.get('waiting'):
        # A newly published filing sometimes has income tags before revenue
        # or vice versa. Retry incomplete recent statements for a week.
        covered = {r['acc'] for r in previous.get('reports', [])}
        recent = (date.today()-timedelta(days=7)).isoformat()
        # Amendments frequently restate just one amount by design.
        incomplete = any(r['filed'] >= recent and not r['form'].endswith('/A')
                         and not {'sales','net'} <= r['current'].keys()
                         for r in previous.get('reports', []))
        if not incomplete and not any(acc not in covered and filed >= recent and
                (form.startswith('6-K') or form.endswith('/A')) for acc, (filed, form, _) in selected.items()):
            return previous
    try:
        doc = client.get(f'api/xbrl/companyfacts/CIK{cik}.json')
        verify(doc, cik)
        reports = statements(doc, selected, target['financial'])
    except HTTPError as exc:
        if exc.code != 404:
            raise
        reports = []
    # Keep previous good facts on temporarily incomplete responses or older
    # filings falling out of the recent-submissions window.
    merged = {(r['acc'], r['freq'], r['end'], r['currency']):r for r in (previous or {}).get('reports', [])}
    for r in reports:
        key=(r['acc'],r['freq'],r['end'],r['currency'])
        old=merged.get(key)
        if old and old.get('source')!='CSV':
            # An incomplete re-fetch can add a field while omitting a
            # different one. Require the very same filing and taxonomy.
            if any(old.get(k) != r.get(k) for k in ('filed','form','ifrs')):
                continue
            for name in ('current','prior'):
                a,b = old[name],r[name]
                if name=='prior' and (old.get('prev'),old.get('priorAcc')) != (r.get('prev'),r.get('priorAcc')):
                    if not b:
                        r.update(prior=a, prev=old.get('prev'), priorAcc=old.get('priorAcc'))
                    continue
                if any(a[k] != b[k] for k in a.keys() & b.keys()):
                    r[name] = a
                    continue
                combined = a | b
                if 'cfo' in combined and 'capex' in combined and combined['cfo'][2:] != combined['capex'][2:]:
                    combined.pop('capex' if 'cfo' in a else 'cfo')
                r[name] = combined
        merged[key]=r
    reports = list(merged.values())
    return dict(filings=selected, reports=reports, waiting=waiting_for(selected, reports))
