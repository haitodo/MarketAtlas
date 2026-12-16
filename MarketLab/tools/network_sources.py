"""Download the non-SEC research inputs at the pinned revisions. Confirm their terms in network-data.md first."""
import sys,json,hashlib,urllib.request,shutil
from pathlib import Path
cache=Path(sys.argv[1])
cache.mkdir(exist_ok=True,parents=True)
files=json.loads((Path(__file__).resolve().parents[1]/'data/network-sources.json').read_text('utf8'))
for name,spec in files.items():
    if Path(name).name!=name or not spec['url'].startswith(('https://huggingface.co/datasets/','https://raw.githubusercontent.com/')):
        raise ValueError(name)
    file=cache/name
    tmp=file.with_suffix('.download')
    if not file.exists():
        with urllib.request.urlopen(spec['url'],timeout=120) as src,tmp.open('wb') as dst:shutil.copyfileobj(src,dst)
    with (file if file.exists() else tmp).open('rb') as f:
        if hashlib.file_digest(f,'sha256').hexdigest()!=spec['sha256']:raise ValueError('Input hash mismatch '+name)
    if not file.exists():tmp.rename(file)
    print(name,'verified')
