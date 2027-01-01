#!/usr/bin/env python3
"""Sync upstream lists.json, its separate search index (index.json) and list icons (icons.json)."""
import json, re, subprocess, sys
from pathlib import Path
from urllib.parse import urlsplit
def validate_index(doc, version):
    if not isinstance(doc, dict) or doc.get('schema') != 2:
        raise ValueError('Unsupported search index schema')
    if doc.get('version') != version:
        raise ValueError('Search index version does not match the manifest')
    if not isinstance(doc.get('domains'), str):
        raise ValueError('Unsupported search index dictionary')
    if len(doc['domains'].encode()) > 2 * 1024 * 1024:
        raise ValueError('Search index dictionary is too large')
    entries = doc.get('entries')
    if not isinstance(entries, dict) or len(entries) > 4096:
        raise ValueError('Unsupported search index entries')
    for k, v in entries.items():
        if not isinstance(k, str) or not k or not isinstance(v, list) or len(v) != 2:
            raise ValueError(f'Unsupported index entry: {k}')
        if not isinstance(v[0], str) or type(v[1]) is not int or v[1] not in (0, 1):
            raise ValueError(f'Unsupported index entry: {k}')
        if len(v[0]) > 1024 * 1024:
            raise ValueError(f'Search index entry is too large: {k}')
    return {'schema': 2, 'version': version, 'domains': doc['domains'], 'entries': entries}


root = Path(__file__).resolve().parents[1]
path = root / 'assets/catalog/index.json'
search_path = root / 'assets/catalog/search-index.json'
old = json.loads(path.read_text())['entries']
src = Path(sys.argv[1])
manifest = json.loads(src.read_text())
idx = {x.get('manifestFile', x['file']): x for x in old}
index_ref = manifest.get('index')
index_doc = None
if index_ref is not None:
    if not isinstance(index_ref, str) or not re.fullmatch(r'[\w.-]+(?:/[\w.-]+)*', index_ref, re.ASCII) or any(x in ('.', '..') for x in index_ref.split('/')):
        raise ValueError(f'Unsupported index reference: {index_ref!r}')
    index_src = src.parent / index_ref
    index_doc = validate_index(json.loads(index_src.read_text()), manifest.get('version'))
entries = []
for section in ('domain_lists', 'categories'):
    for row in manifest[section]:
        file = row['file']; binary = row.get('format') == 'srs'
        url = row.get('url') or manifest['base_url'].rstrip('/') + '/' + file
        if not re.fullmatch(r'[\w.-]+(?:/[\w.-]+)*', file, re.ASCII) or any(x in ('.', '..') for x in file.split('/')) or urlsplit(url).scheme != 'https':
            raise ValueError(f'Unsupported entry: {file}')
        samples = {}
        if index_doc is None:
            # Манифест без index: сохраняем домены из прежнего снимка, если ссылка та же.
            cached = idx.get(file, {})
            samples = {k: v for k, v in cached.items() if k in ('domains', 'partial') and cached.get('url', url) == url}
            if isinstance(row.get('domains'), list): samples['domains'] = row['domains']
            if isinstance(row.get('partial'), bool): samples['partial'] = row['partial']
        entries.append(dict(id=row['id'], name=row['name_ru'], file=file.removesuffix('.lst') if binary else file, manifestFile=file,
                            format='srs' if binary else 'domains_file' if row.get('kind') == 'domains' else 'prefixes_file', url=url,
                            kind='Домены' if row.get('kind') == 'domains' else 'Подсети / набор SRS', source=row.get('source', 'splify2/splify2-lists'),
                            **({'count': row['count']} if 'count' in row else {}), **samples))
order = {k: i for i, k in enumerate(idx)}
entries.sort(key=lambda x: order.get(x['manifestFile'], len(idx)))
assert len({x['id'] for x in entries}) == len(entries) == len({x['file'] for x in entries})
path.write_bytes((json.dumps({'version': manifest['version'], 'base_url': manifest['base_url'], 'entries': entries}, ensure_ascii=False, indent=2) + '\n').encode())
if index_doc is not None:
    search_path.write_bytes((json.dumps(index_doc, ensure_ascii=False, separators=(',', ':')) + '\n').encode())
elif search_path.exists():
    search_path.unlink()
# Значки лежат рядом с манифестом. Нет файла (старый источник) — прежний снимок остаётся.
icons_src = src.parent / 'icons.json'
if icons_src.is_file():
    if json.loads(icons_src.read_text()).get('schema') != 1: raise ValueError('Unsupported icons schema')
    (root / 'assets/catalog/icons.json').write_bytes(icons_src.read_bytes())
    subprocess.run([sys.executable, str(root / 'ui/scripts/logos.py')], check=True)
