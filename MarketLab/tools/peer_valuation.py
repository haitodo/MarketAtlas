"""Shared leave-one-issuer-out regression for the initial dataset and EDGAR updates."""
import collections
import math

import numpy as np


def peer_valuation(inputs):
    groups=collections.defaultdict(dict)
    for r in inputs:
        for dim in [2,3]:
            if r[dim] and r[dim] not in ('n/a','Unknown','不明'):groups[dim,r[dim]].setdefault(r[1],r)
    # Each issuer held out completely including its other share classes. Fit to peers only.
    peerrows=[]
    def X(r):return [math.log(r[5]),*r[6:9]]
    for r in inputs:
        for dim,nmin in [(2,25),(3,40)]:
            peers=[v for k,v in groups[dim,r[dim]].items() if k!=r[1]]
            if len(peers)<nmin:continue
            x=np.array([X(v) for v in peers])
            y=np.log([v[4] for v in peers])
            low,high=np.quantile(x,[.025,.975],axis=0)
            x=np.clip(x,low,high)
            mean=x.mean(axis=0);scale=x.std(axis=0)
            scale[scale<1e-8]=1
            x=(x-mean)/scale
            own=(np.clip(X(r),low,high)-mean)/scale
            y=np.clip(y,*np.quantile(y,[.025,.975]))
            beta=np.linalg.solve(x.T@x+np.eye(4)*5,x.T@(y-y.mean()))
            resid=y-y.mean()-x@beta
            err=np.median(abs(resid-np.median(resid)))
            baseline=math.exp(float(own@beta+y.mean()))
            peerrows.append([r[0],r[dim],'industry' if dim==2 else 'sector',len(peers),baseline,r[4],(r[4]/baseline-1)*100,math.log(r[4]/baseline),float(err)])
            break
    return peerrows
