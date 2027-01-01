#!/usr/bin/env python3
"""Пересобрать ui/src/logos.ts (вшитый запасной набор значков) и docs/Icons-NOTICE.txt из снимка assets/catalog/icons.json.

    python3 ui/scripts/logos.py

Сами значки живут в splify2-lists (icons.json и icons.py: там источники, лицензии и правила добавления).
Снимок в панели обновляет ci/sync-catalog.py вместе с каталогом, он же вызывает этот скрипт."""
import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
doc = json.loads((root / 'assets/catalog/icons.json').read_text(encoding='utf-8'))
js = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
def icon(i):
    return js({k: i[k] for k in ('d', 'color', 'w', 'evenodd') if k in i})
by = {}
for i in doc['icons'].values():
    by.setdefault(i['license'], set()).add(i['source'].split('/')[2])
lic = '\n'.join('     %s — %d шт. (%s)' % (l, sum(i['license'] == l for i in doc['icons'].values()), ', '.join(sorted(h))) for l, h in sorted(by.items()))
text = '''/* СОБРАНО ui/scripts/logos.py из assets/catalog/icons.json — правьте не этот файл, а icons.json в splify2-lists.
   Вшитый запасной набор значков: он виден без интернета и до первой загрузки каталога.
   Источник и лицензия каждого значка — поля source и license в assets/catalog/icons.json. Лицензии:
%s
   Пути приведены к полю 24×24, одному цвету и округлены. Товарные знаки принадлежат владельцам;
   здесь — только чтобы узнать сервис. */
export interface Logo { d: string; color: string; w?: number; evenodd?: boolean }
export const ICONS_VERSION = %s
export const LOGOS: Record<string, Logo> = {
%s
}
/** id списка каталога → ключ значка. */
export const LIST_ICONS: Record<string, string> = {
%s
}
/** Списки, которым значка намеренно нет: источника с ясной лицензией не нашлось. */
export const NO_ICON: string[] = %s
''' % (lic, js(doc['version']), '\n'.join('  %s: %s,' % (js(k), icon(v)) for k, v in doc['icons'].items()),
       '\n'.join('  %s: %s,' % (js(k), js(v)) for k, v in doc['lists'].items()), js(list(doc['without'])))
(root / 'ui/src/logos.ts').write_bytes(text.encode())
# Уведомление едет в пакете: лицензии CC BY, CC BY-SA, Apache и OFL требуют назвать источник.
changed = 'приведён к полю 24×24 и одному цвету, координаты округлены'
notice = '''Значки списков в SteerUI

Пути логотипов и знаков взяты из открытых наборов. Каждый %s;
у части взят один слой или фрагмент исходника. Товарные знаки принадлежат их владельцам
и служат только для узнавания сервиса; владельцы знаков SteerUI не поддерживают и не одобряют.

Лицензии: CC0-1.0 https://creativecommons.org/publicdomain/zero/1.0/
CC-BY-4.0 https://creativecommons.org/licenses/by/4.0/
CC-BY-SA-4.0 https://creativecommons.org/licenses/by-sa/4.0/
Apache-2.0 https://www.apache.org/licenses/LICENSE-2.0
ISC https://github.com/lucide-icons/lucide/blob/main/LICENSE (Lucide Contributors; Feather, Cole Bemis, MIT)
MIT https://github.com/tabler/tabler-icons/blob/main/LICENSE (Paweł Kuna), https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE (Microsoft Corporation)
OFL-1.1 https://openfontlicense.org (Mana, Andrew Gioia)
CC-BY-SA-4.0: Arcticons — Donnnno и авторы Arcticons, https://github.com/Arcticons-Team/Arcticons
PD-textlogo — простые фигуры и текст, не охраняются авторским правом (Wikimedia Commons)

''' % changed + '\n'.join('%s — %s, %s' % (k, i['license'], i['source']) for k, i in doc['icons'].items()) + '\n'
(root / 'docs/Icons-NOTICE.txt').write_bytes(notice.encode())
