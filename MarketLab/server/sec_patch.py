"""A small local wire format. Never resend unrelated price series or research on each update."""

PEER_VALUES = ('peer_baseline', 'peer_gap', 'psr_percentile_peer')
SCREEN_VALUES = ('psr','gap','peers','peer_group','level','peer_psr','relative_z','implied_3y','candidate')


def earnings_patch(updated):
    """Every publication is cumulative. A tab can safely miss intermediate versions."""
    f = updated['finance']
    fields = {k:f[k] for k in ('asOf','notes','secVersion','pca','axes')}
    rows, profiles, history, screens = {}, {}, {}, {}
    for ref in f['rows']:
        t = ref['ticker']
        chart = f['network']['h'].get(t)
        screen = f.get('benefits', {}).get(t)
        if 'sec' in ref or 'secWaiting' in ref:
            rows[t] = ref
            profiles[t] = f['profiles'][t]
            if chart is not None:
                history[t] = chart
            if screen:
                screens[t] = screen
        else:
            # A new annual result can change the ranking, regression and PCA
            # coordinates of a company which didn't itself report this week.
            rows[t] = {k:ref[k] for k in ('projection_x','projection_y','projection_z')}
            rows[t]['values'] = {k:ref['values'].get(k) for k in PEER_VALUES}
            if chart is not None:
                history[t] = {'model':chart.get('model')}
            if screen:
                screens[t] = {k:screen.get(k) for k in SCREEN_VALUES}
    return dict(fields=fields, rows=rows, history=history, profiles=profiles, screens=screens,
                metrics=updated['metrics'])
