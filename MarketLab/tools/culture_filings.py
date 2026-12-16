"""Identify candidate passages in the opening business sections of annual filings."""
import gzip
import json
from pathlib import Path
import re
import sys

# One passage per category, avoiding generic mentions of staffing/legal risks.
RULES = {
    'team': r'\b(?:our (?:[a-z-]+ ){0,2}(?:engineers|scientists|engineering team|research (?:team|staff)|R&D (?:team|personnel|staff))|(?:employ|team of|including|workforce of|staff of|consist(?:s|ing) of) (?:[a-z0-9,+-]+ ){0,4}(?:engineers|scientists)|\d[\d,]* (?:of (?:our|these) )?(?:employees [^.]{0,32})?(?:in|engaged in|dedicated to) (?:research and development|R&D|engineering))\b',
    'output': r'\b(?:(?:we|we currently|we also|we collectively|we have) (?:own|hold|held|obtained|been (?:issued|granted)|had|received|owned) (?:[a-z0-9,+-]+ |U\.S\. ){0,8}(?:patents|patent applications)|our (?:issued patents|patent portfolio)|(?:we|our scientists|our researchers) (?:have )?published [^.]{0,70}(?:papers|articles|peer-reviewed))\b',
    'lab': r'\b(?:hackathons?|innovation (?:labs?|laborator(?:y|ies)|contests?|challenges?|competitions?|hubs?|centers?)|innovation days?|technical fellows?|intrapreneur(?:s|ship)|internal incubator|employee invention|(?:we|our engineers) (?:actively )?(?:contribute to|maintain|publish|contributed to) (?:[a-z-]+ ){0,3}open[- ]source)\b',
    'purpose': r'\b(?:our (?:corporate |founding |long-term )?(?:mission|vision|purpose) (?:is|remains|has been|to|of|–|:)|(?:we are|we were) (?:founded (?:on the belief|to)|on a mission to)|our mission statement|our vision for (?:the future|a world)|our ambition is to)\b',
    'alignment':r'\b(?:(?:our |the )?(?:employees|people|associates|workforce|team members|colleagues|culture) [^.;|]{0,84}(?:our |the )(?:purpose|mission|vision)\b|our (?:purpose|mission|vision)\b[^.;|]{0,84}\b(?:employees|colleagues|workforce|team members|associates|talent)|(?:shared|united by (?:our|a)|driven by our) (?:mission|purpose|vision)\b|mission-driven (?:culture|team|employees|workforce))',
    'survey':r'\b(?:(?:employee|team member|workforce|colleague|associate|annual|internal|our|employee experience) (?:[a-z-]+ ){0,2}(?:engagement|satisfaction|pulse) (?:survey|score|index)s?|employee (?:net promoter score|survey[s]?)|(?:our |an? |the )eNPS)\b',
    'dialogue':r'\b(?:town[- ]halls?|all[- ]hands meetings?|ask[- ]me[- ]anything sessions?|listening sessions?|employee listening sessions?)\b',
}
PATTERNS = {k:re.compile(p,re.I|re.ASCII) for k,p in RULES.items()}
LONG = re.compile(r'\b(?:our (?:long[- ]term (?:vision|goal|ambition|objective)|ambitious goal) (?:is|of|to|remains)|(?:our|we have (?:a|set a)) (?:goal|target|ambition|vision) (?:is )?(?:to |of )?[^.;|]{0,135}\bby (?:the (?:year|end of) )?20[3-9]\d|we (?:aim|aspire|seek|have committed|are committed) to [^.;|]{0,135}\bby (?:the (?:year|end of) )?20[3-9]\d)\b',re.I|re.ASCII)
PATTERNS['future']=LONG
# Limit scanning and excerpt length. Rules match statements, not a company's performance.
def passages(text):
    text=re.sub(r'\s+', ' ',re.sub(r'!\[[^\]]{0,160}\]\([^)]{0,200}\)|<[^>]{1,50}>|[|*_#]+',' ',text[:180000]))
    results={}
    for key,pattern in PATTERNS.items():
        for m in pattern.finditer(text):
            left=max(text.rfind('. ',0,m.start())+2,m.start()-80)
            right=text.find('. ',m.end()+24)
            right=min(left+380,right+1 if right!=-1 else len(text))
            snippet=text[left:right].strip()
            if len(snippet)<36 or re.search(r'\b(?:could|unable to|no issued|no patents|do not (?:own|hold)|no material patent|we have not|may not|if we (?:are|fail)|may adversely|risk factors|our competitors)\b',snippet[:m.end()-left+18],re.I):
                continue
            results[key]=('…' if left and text[left-2:left]!='. ' else '')+snippet+('…' if not snippet.endswith('.') else '')
            break
    return results


def scan(cache):
    out=cache/'clues'
    out.mkdir(exist_ok=True)
    todo=[f for f in cache.glob('*.txt.gz') if not (out/(f.name[:20]+'.json')).exists()]
    print('scanning',len(todo),flush=True)
    for i,f in enumerate(todo):
        try:
            with gzip.open(f,'rt',encoding='utf8') as src:
                found=passages(src.read(180000))
        except (EOFError,gzip.BadGzipFile):
            continue
        (out/(f.name[:20]+'.json')).write_text(json.dumps(found,ensure_ascii=False),encoding='utf8')
        if i%500==499:
            print(i+1,flush=True)


if __name__=='__main__':
    scan(Path(sys.argv[1]))
