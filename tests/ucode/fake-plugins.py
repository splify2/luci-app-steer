"""Core 2.3.0 CLI shapes, with no network or access to the host package manager."""
import json, os, sys, time
from pathlib import Path

root = Path(os.environ['FIX'])
args = sys.argv[1:]
installed = root / 'installed.json'
rows = json.loads(installed.read_text()) if installed.exists() else []

def candidate(id, **more):
    return dict(id=id, name=id.upper(), version='2.3.0', compatible=True, **more)

def reply(**fields):
    print(json.dumps(dict(ok=True, **fields)))

if args == ['schema']:
    variants = {'direct': {}, **{k: {} for r in rows for k in r['kinds']}}
    print(json.dumps({'properties': {'outputs': {'additionalProperties': {'x-variants': variants}}}}))
elif args == ['list', '--json']:
    reply(plugins=rows)
elif args == ['status', '--json']:
    reply(plugins=rows, auto={'window':'03:00-05:00','last_check':None,'next':'2026-12-13T04:30:00Z'}, busy=False)
elif args in (['update','--json'], ['update','tgws','--json'], ['migrate','--json']):
    with (root/'launches').open('a') as f: print(*args,file=f)
    while (root/'hold').exists(): time.sleep(.02)
    if (root/'error').exists():
        print((root/'error').read_text()); sys.exit(1)
    if args[0]=='migrate': reply(installed=[])
    else: reply(updated=[] if len(args)==2 else [{'id':'tgws','old':'2.3.0','version':'2.5.0'}])
elif args == ['repo', 'list', '--json']:
    reply(repos=[json.loads(f.read_text()) for f in (root/'plugins/repos.d').glob('*.json')])
elif args == ['search', '--json']:
    view = os.getenv('STEER_PLUGIN_ETC')
    if view == str(root/'run/seed'):
        assert not json.loads((Path(view)/'repos.d/feed.json').read_text()).get('url')
        reply(plugins=[candidate('vless', size=3, requires={'plugins': {'net1':'*'}}), candidate('net1', size=3),
                       candidate('awg', size=3, requires={'system':['kmod-amneziawg|kmod-wireguard']}),
                       candidate('warpbox', size=3, requires={'plugins':{'awg':'*'}}), candidate('pruned', size=3)])
    elif view == str(root/'run/extended'):
        reply(plugins=[candidate('tgws', repo='splify2-extended-plugins'), candidate('other-extended')])
    else:
        assert view is None
        found=[candidate('repo-demo'), {**candidate('wrong-arch'), 'compatible':False}, candidate('../forged')]
        if (root/'plugins/repos.d/splify2-extended-plugins.json').exists():
            found.append(candidate('tgws', repo='splify2-extended-plugins', latest='2.5.0'))
        reply(plugins=found)
elif len(args)==3 and args[0] in ('install','ensure','remove') and args[2]=='--json':
    op,id,_=args
    with (root/'launches').open('a') as f: print(op,id,file=f)
    if id=='tgws': assert (root/'plugins/repos.d/splify2-extended-plugins.json').exists()
    print('Проверка: '+id, file=sys.stderr, flush=True)
    if (root/'large-log').exists(): print('x'*16000+' marker', file=sys.stderr, flush=True)
    while (root/'hold').exists(): time.sleep(.02)
    if (root/'error').exists():
        print((root/'error').read_text()); sys.exit(1)
    if op=='remove': rows=[r for r in rows if r['id']!=id]
    else: rows.append(dict(id=id, name=id, version='2.3.0', kinds=['tunnel:vless' if id=='vless' else id], state='enabled'))
    installed.write_text(json.dumps(rows))
    (root/'reloads').open('a').write(op+'\n')  # the manager itself reloads the daemon
    reply(id=id, **({'version':'2.3.0'} if op!='remove' else {}))
else: sys.exit('unexpected '+repr(args))
