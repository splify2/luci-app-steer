#!/usr/bin/env python3
"""Sync an upstream lists.json; retain search samples only for their exact source file."""
import json, re, sys
from pathlib import Path
from urllib.parse import urlsplit
path = Path(__file__).resolve().parents[1] / 'assets/catalog/index.json'
old = json.loads(path.read_text())['entries']
manifest = json.loads(Path(sys.argv[1]).read_text())
idx = {x.get('manifestFile', x['file']): x for x in old}
entries = []
for section in ('domain_lists', 'categories'):
    for row in manifest[section]:
        file = row['file']; binary = row.get('format') == 'srs'
        url = row.get('url') or manifest['base_url'].rstrip('/') + '/' + file
        if not re.fullmatch(r'[\w.-]+(?:/[\w.-]+)*', file, re.ASCII) or any(x in ('.','..') for x in file.split('/')) or urlsplit(url).scheme != 'https':
            raise ValueError(f'Unsupported entry: {file}')
        cached = idx.get(file, {})
        samples = {k:v for k,v in cached.items() if k in ('domains','prefixes','conditions','partial') and cached.get('url',url)==url}
        entries.append(dict(id=row['id'], name=row['name_ru'], file=file.removesuffix('.lst') if binary else file, manifestFile=file,
                            format='srs' if binary else 'domains_file' if row.get('kind')=='domains' else 'prefixes_file',url=url,
                            kind='Домены' if row.get('kind')=='domains' else 'Подсети / набор SRS',source=row.get('source','splify2/splify2-lists'),
                            **({'count':row['count']} if 'count' in row else {}),**samples))
order={k:i for i,k in enumerate(idx)};entries.sort(key=lambda x:order.get(x['manifestFile'],len(idx)))
assert len({x['id'] for x in entries}) == len(entries) == len({x['file'] for x in entries})
path.write_text(json.dumps({'version':manifest['version'],'base_url':manifest['base_url'],'entries':entries},ensure_ascii=False,indent=2)+'\n')
