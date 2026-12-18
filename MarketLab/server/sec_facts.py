"""Normalize selected Company Facts filings. Amounts stay in filing units until chart export."""
from collections import defaultdict
from datetime import date
from math import isfinite
import re

from tools.fundamentals import POINT, TAGS
from tools.statement_facts import ANNUAL, TOTALS, CONTRACT, duration
from .sec_feed import FORMS, ACCESSION

TYPES = {k: tuple(v.split()) for k, v in TAGS.items()}
TYPES['sales'] = TOTALS + CONTRACT
KEYS = {tag: key for key, tags in TYPES.items() for tag in tags}
CORE = {'sales', 'op', 'net'}
SHARES = {'shares', 'diluted', 'basic'}
QUARTER = {'sales', 'op', 'net', 'capex', 'cfo'}
PERIODS = {1:'q', 2:'s', 4:'y'}


def _read(doc, since):
    # Keep each period, presentation currency and accession separate. If a tag
    # has conflicting contexts in a filing, neither value is safe.
    grouped = defaultdict(dict)
    for ns in ('us-gaap', 'ifrs-full'):
        for tag, concept in doc['facts'].get(ns, {}).items():
            key = KEYS.get(tag)
            if not key:
                continue
            for unit, items in concept.get('units', {}).items():
                if key in SHARES:
                    if unit != 'shares':
                        continue
                elif not re.fullmatch(r'[A-Z]{3}/shares' if key == 'eps' else r'[A-Z]{3}', unit):
                    continue
                currency = unit.split('/')[0]
                for x in items:
                    end, start, filed = x['end'], x.get('start'), x['filed']
                    if end < since or end > filed or x['form'].removesuffix('/A') not in FORMS:
                        continue
                    if (key in POINT) != (not start) or not ACCESSION.fullmatch(x['accn']):
                        continue
                    length = duration((date.fromisoformat(end)-date.fromisoformat(start)).days + 1) if start else 0
                    if length is None or (length == 4 and x['form'].startswith('10-Q')):
                        continue
                    val = x['val']
                    if type(val) not in (float, int) or not isfinite(val) or (key in SHARES and val <= 0):
                        continue
                    group = grouped[ns, currency, end, start, length, filed, x['accn'], x['form']]
                    group[tag] = val if group.get(tag, val) == val else None
    return grouped


def _pick(raw, financial):
    data = {}
    for key in {KEYS[tag] for tag in raw}:
        for tag in TYPES[key]:
            if raw.get(tag) is not None:
                data[key] = [raw[tag], tag]
                break
    if financial and 'netinterest' in data and 'noninterest' in data and (
            'sales' not in data or data['sales'][1] in CONTRACT):
        data['sales'] = [data['netinterest'][0] + data['noninterest'][0], 'bankSum']
    if data.get('sales', [0])[0] < 0:
        del data['sales']
    return data


def statements(doc, selected, financial):
    """Extract only actual filing periods, not every comparative column in a new filing."""
    if not selected:
        return []
    since = date.fromisoformat(min(item[0] for item in selected.values()))
    since = since.replace(year=since.year-3, day=min(28, since.day)).isoformat()
    groups = _read(doc, since)
    flows = defaultdict(dict)
    cumulative = defaultdict(list)
    for (ns, unit, end, start, length, filed, acc, form), raw in sorted(groups.items(), key=lambda kv: kv[0][5:7]):
        if not length or unit == 'shares':
            continue
        data = _pick(raw, financial)
        for other in (groups.get((ns, 'shares', end, start, length, filed, acc, form), {}),
                      groups.get((ns, unit, end, None, 0, filed, acc, form), {}),
                      groups.get((ns, 'shares', end, None, 0, filed, acc, form), {})):
            data.update(_pick(other, financial))
        key = (ns, unit, end, filed, acc, form)
        slot = flows[key]
        if len(data) > len(slot.get(length, {})):
            slot[length] = data
        if length > 1:
            # Q2/Q3 cash flow, or Q4 = FY less nine months. Require an identical
            # concept, fiscal start and currency. EPS and share counts are not additive.
            for when, prior_id, prev_end, prev in reversed(cumulative[ns, unit, start, length-1]):
                if when > filed or duration((date.fromisoformat(end)-date.fromisoformat(prev_end)).days) != 1:
                    continue
                delta = {k:[data[k][0]-prev[k][0], data[k][1], prior_id]
                         for k in QUARTER & data.keys() & prev.keys() if data[k][1] == prev[k][1]}
                if delta:
                    slot['delta'] = delta
                    break
        if length < 4:
            cumulative[ns, unit, start, length].append((filed, acc, end, data))

    candidates = defaultdict(list)
    for (ns, unit, end, filed, acc, form), slot in flows.items():
        if 'delta' in slot:
            quarter = slot.setdefault(1, {})
            for key, field in slot['delta'].items():
                if key == 'sales' and field[0] < 0 or key == 'capex' and field[0] < 0:
                    continue
                quarter.setdefault(key, field)
        for length, freq in PERIODS.items():
            current = slot.get(length, {})
            if not current.keys() & CORE:
                continue
            if freq == 'y' and form.removesuffix('/A') not in ANNUAL | {'8-K', '6-K'}:
                continue
            if freq == 's' and form.removesuffix('/A') not in {'6-K','8-K'}:
                continue  # YTD and short first fiscal years are not half-year reports.
            cur = dict(current)
            # Do not subtract a YTD-derived cash amount from a differently sourced capex.
            if 'capex' in cur and 'cfo' in cur and cur['capex'][2:] != cur['cfo'][2:]:
                del cur['cfo']
            candidates[ns, unit, freq].append(dict(
                freq=freq, currency=unit, end=end, filed=filed, acc=acc, form=form, current=cur))
    by_filing = {}
    for (ns, unit, freq), group in candidates.items():
        for item in group:
            acc, end, form = item['acc'], item['end'], item['form']
            if acc not in selected or selected[acc][:2] != [item['filed'], form]:
                continue
            # For periodic forms the EDGAR report date is the fiscal end. On
            # an 8-K the report date instead refers to the announcement.
            report = selected[acc][2]
            if form.removesuffix('/A') in ANNUAL | {'10-Q'} and report and end != report:
                continue
            if (date.fromisoformat(item['filed']) - date.fromisoformat(end)).days > 400 and not report:
                continue
            prior = max((p for p in group if p['filed'] <= item['filed'] and
                         345 <= (date.fromisoformat(end)-date.fromisoformat(p['end'])).days <= 385),
                        key=lambda p:(p['acc']==acc, p['filed'], len(p['current'])), default=None)
            item['prior'] = prior['current'] if prior else {}
            item['prev'] = prior['end'] if prior else None
            item['priorAcc'] = prior['acc'] if prior else None
            item['ifrs'] = ns == 'ifrs-full'
            key = acc, freq
            old = by_filing.get(key)
            if not old or (end, len(item['current'])) > (old['end'], len(old['current'])):
                by_filing[key] = item
    return sorted(by_filing.values(), key=lambda item: (item['end'], item['filed'], item['freq']))
