#!/usr/bin/env python3
"""Скачать файлы списков каталога в assets/catalog/lists: пакет несёт их с собой,
и первое применение правила не зависит от доступа к GitHub. Запускать после sync-catalog.py."""
import json, shutil, subprocess, sys, tempfile
from pathlib import Path
root = Path(__file__).resolve().parents[1] / 'assets/catalog'
entries = json.loads((root / 'index.json').read_text())['entries']
out = root / 'lists'
tmp = Path(tempfile.mkdtemp())
bad = []
for e in entries:
    dst = tmp / e['file']; dst.parent.mkdir(parents=True, exist_ok=True)
    ok = subprocess.run(['curl', '-fsSL', '--proto', '=https', '--max-time', '60', '--max-filesize', '8388608', '-o', dst, e['url']]).returncode == 0
    ok = ok and dst.stat().st_size > 0 and (e['format'] != 'srs' or dst.read_bytes()[:3] == b'SRS')
    if not ok: bad.append(e['id'])
if bad: sys.exit('не скачались: ' + ', '.join(bad))
shutil.rmtree(out, ignore_errors=True); shutil.move(tmp, out)
files = sorted(f'usr/share/steer-ui/lists/{p.relative_to(out).as_posix()}' for p in out.rglob('*') if p.is_file())
listing = Path(__file__).resolve().parents[1] / 'tests/package-files.txt'
keep = [l for l in listing.read_text().splitlines() if not l.startswith('usr/share/steer-ui/lists/')]
listing.write_bytes(('\n'.join(sorted(keep + files, key=lambda s: s.encode())) + '\n').encode())
print(f'{len(files)} файлов списков')
