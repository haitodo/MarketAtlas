"""Refresh only the reviewed public organization roster. Output contains no account names."""
import csv
import io
from pathlib import Path
import re
import sys
import time
import urllib.parse
import urllib.request

DATA = Path(__file__).resolve().parents[1]/'data'
# All windows UTC. Count an actor only once within one organization. GitHub
# WatchEvent records a star, not a subscription. PRs are counted only on open.
QUERY = """SELECT org, countIf(months>0) AS contributors,countIf(months>=2) AS returning,sum(pushes) AS pushes_total,sum(prs) AS prs_total,countIf(months=0 AND reactions>0) AS observers, sum(stars), sum(forks)
FROM (SELECT splitByChar('/',repo_name)[1] AS org,actor_login,uniqExactIf(toMonth(created_at),event_type IN ('PushEvent','PullRequestEvent')) AS months,countIf(event_type='PushEvent') AS pushes,countIf(event_type='PullRequestEvent') AS prs,countIf(event_type='WatchEvent') AS stars,countIf(event_type='ForkEvent') AS forks, stars+forks AS reactions
FROM github_events WHERE event_type IN ('PushEvent','PullRequestEvent','WatchEvent','ForkEvent') AND (ORG_CONDITION) AND created_at >= '2026-04-01' AND created_at < '2026-07-01' AND (event_type!='PullRequestEvent' OR action='opened') AND NOT match(lower(actor_login),'bot]$|[-_]bot$|^dependabot|^renovate-bot|^github-actions|^copilot$') GROUP BY org,actor_login) GROUP BY org ORDER BY org FORMAT TSV"""


def fetch(orgs):
    if not all(re.fullmatch('[a-zA-Z0-9-]+', org) for org in orgs):
        raise ValueError('Invalid organization')
    where=' OR '.join("startsWith(repo_name,'"+org+"/')" for org in orgs)
    url='https://play.clickhouse.com/?user=play&query='+urllib.parse.quote(QUERY.replace('ORG_CONDITION',where))
    with urllib.request.urlopen(url,timeout=60) as resp:
        text=resp.read().decode()
    result={}
    for name,*values in csv.reader(io.StringIO(text),delimiter='\t'):
        if name not in orgs or len(values)!=7 or name in result:
            raise ValueError(name)
        result[name]=list(map(int,values))
    return result


def refresh(target):
    with (DATA/'culture-github.csv').open(encoding='utf8',newline='') as f:
        header,*roster=csv.reader(f)
    result={}
    for i in range(0,len(roster),25):
        result.update(fetch([r[2] for r in roster[i:i+25]]))
        time.sleep(1)
    with target.open('x',encoding='utf8',newline='') as f:
        w=csv.writer(f)
        w.writerow(header)
        for t,cik,org,*_ in roster:
            if org in result:
                w.writerow([t,cik,org,*result[org]])
            else:
                print('No observations',t,org)


if __name__=='__main__':
    refresh(Path(sys.argv[1]))
