"""Merge a reviewed market export with the existing, pinned offline catalog.

Usage: python3 scripts/enrich-market.py plugins.json 全部插件.csv data/approved-0.8.0.json
approved.json lists additional numeric IDs independently verified by origin,
hash, unpack and inspect. Never replace a working package merely by URL.
"""
import csv, gzip, json, sys
from collections import Counter
from pathlib import Path

file = Path('data/catalog.json.gz')
index = json.loads(gzip.decompress(file.read_bytes()))
market = json.loads(Path(sys.argv[1]).read_text())
approved = set(json.loads(Path(sys.argv[3]).read_text()))
with open(sys.argv[2], encoding='utf-8-sig') as f:
    scan = list(csv.DictReader(f))
assert len(scan) == len(index['rows']) == len(market['plugins'])
for s in scan:
    i = int(s['序号'])
    r, p = index['rows'][i-1], market['plugins'][i-1]
    assert r['url'] == s['来源'] == p['url'] and r['id'] == i
    r['downloads'] = p.get('downloads') or 0
    if i in approved:
        assert s['市场包复核'] == '注册通过' and len(s['市场包SHA256']) == 64
        r.pop('reason', None)
        r.update(mode={'原生':'native', '转换':'convert'}[s['市场包模式']],
                 pkg=s['实际包名'].lstrip("'"), source=s['下载渠道'], version=s['市场版本'],
                 sha=s['市场包SHA256'], methods=s['方法'][:300], events=s['事件'][:260],
                 cap=p.get('capabilities') or [], risk='仅验证后端注册，原客户端与附加服务可能不可用')
        if r['source']=='release':
            r['archive']=p['tarball']
    # An observed result belongs to the tested archive, not to every version.
    if r.get('mode'):
        r['review'] = '注册通过' if i in approved or s['内置状态'].endswith('注册通过') else s['内置状态']
        if r['review'] in ['隔离受限','注册失败','安装预检失败']:
            r['issue']=s['内置结果或未入选原因']
    # These six packages were loaded again with the 0.8.0 worker.
    if i in {87,423,688,3314,7875,9270}:
        r['review']='注册通过'
        r.pop('issue',None)
        if i==7875:
            r['risk']='部分兼容，保留工具，动态系统提示词需专用 DSH Agent'
    tags=[]
    methods=s['方法']
    if s['内置工具数'] not in ('','0') or 'tools.register' in methods: tags.append('工具')
    if s['内置技能数'] not in ('','0') or 'skills.register' in methods or int(s['SKILL文件数'] or 0): tags.append('技能')
    if 'commands.register' in methods: tags.append('命令')
    if 'systemPrompt.section' in methods: tags.append('提示词')
    if s['事件'] or r.get('mode')=='agent': tags.append('事件')
    if s['客户端依赖']: tags.append('界面')
    r['types']=tags or ['其他']
index['date']=market['updated']
file.write_bytes(gzip.compress(json.dumps(index,ensure_ascii=False,separators=(',',':')).encode(),mtime=0))
print(Counter(r.get('mode') for r in index['rows']))
