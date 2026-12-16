"""同じフロントエンドにDBスナップショット・コードを埋め込む。外部通信不要。"""
import sys, re, json
from pathlib import Path
from html import escape
root=Path(__file__).resolve().parents[1]
dist=root/"dist"
html=(dist/"index.html").read_text(encoding="utf8")
data=Path(sys.argv[1]).read_text(encoding="utf8")
assert len(json.loads(data)['metrics'])>0
data=data.replace('<', r'\u003c')
def inline(m, tag):
    file=(dist/m[1]).resolve()
    assert file.is_relative_to(dist.resolve())
    content=file.read_text(encoding='utf8')
    if tag=='style': return '<style>'+content+'</style>'
    js=re.sub(r'</script', lambda m:r'<\/script',content,flags=re.I)
    return '<script type="application/json" id="snapshot">'+data+'</script><script type="module">'+js+'</script>'
html,n=re.subn(r'<script [^>]*src="([^"]+\.js)"[^>]*></script>',lambda m:inline(m,'script'),html)
assert n==1
html,n=re.subn(r'<link [^>]*href="([^"]+\.css)"[^>]*>',lambda m:inline(m,'style'),html)
assert n==1
target=Path(sys.argv[2]) if len(sys.argv)>2 else root/'MarketAtlas.html'
target.write_text(html,encoding='utf8')
print('Offline build:',target,len(html))
