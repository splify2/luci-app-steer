"""Read-only acceptance on the real LuCI page. Run once per installed host theme.
Example: python3 tests/qemu/live-ui.py bootstrap /tmp/shots --url http://10.8.0.1:8088/cgi-bin/luci/admin/services/steer
Only the local browser draft is edited, never applied. The fixture has a WAN rule.
"""
import argparse
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('theme', choices=['bootstrap', 'material', 'argon'])
parser.add_argument('out', type=Path)
parser.add_argument('--url', required=True)
args = parser.parse_args()
args.out.mkdir(parents=True, exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(args=['--no-sandbox'])
    for scheme in ['light', 'dark']:
        page = browser.new_page(viewport={'width': 1280, 'height': 840}, color_scheme=scheme)
        page.set_default_timeout(10000)
        errors = []
        page.goto(args.url)
        password = page.locator('[name=luci_password]')
        password.wait_for()
        page.wait_for_load_state('networkidle')
        password.fill(os.getenv('LUCI_PASSWORD', ''))
        password.press('Enter')
        root = page.locator('.steer-ui'); root.locator('.su-rule-list li').first.wait_for()
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        assert page.locator(f'link[rel=stylesheet][href*="/luci-static/{args.theme}/"]').count(), 'wrong host theme'
        assert root.locator('.su-row-out').first.inner_text().startswith('WAN (eth1)')
        def shot(name, dialog=False, phone=False):
            page.evaluate('document.fonts.ready')
            assert root.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
            assert 'Onest' in root.evaluate('e=>getComputedStyle(e).fontFamily')
            assert root.locator('h1,h2,h3').evaluate_all("els=>els.every(e=>getComputedStyle(e).backgroundImage==='none')")
            if dialog:
                d = page.locator('dialog[open]'); d.wait_for()
                r = d.bounding_box(); w, h = page.viewport_size.values()
                assert abs(r['x']*2+r['width']-w)<2 and abs(r['y']*2+r['height']-h)<2, r
                assert d.evaluate('e=>e.scrollWidth<=e.clientWidth+1')
                if phone: assert r==dict(x=0,y=0,width=w,height=h), r
            page.screenshot(path=args.out/f'live-{args.theme}-{scheme}-{name}.png', animations='disabled')
        shot('rules')
        root.locator('.su-row-open').first.click(); shot('editor')
        page.keyboard.press('Control+k'); page.get_by_role('dialog').get_by_role('searchbox').fill('youtube.com'); shot('search',True)
        page.keyboard.press('Escape'); page.get_by_role('button',name='← К правилам').click()
        nav = root.get_by_role('navigation',name='Разделы Steer')
        nav.get_by_role('button',name='Диагностика').click(); page.get_by_text('Требует внимания',exact=True).wait_for(); shot('diag',True)
        assert page.get_by_text('Советы',exact=True).is_visible()
        page.keyboard.press('Escape'); nav.get_by_role('button',name='Выходы').click(); shot('outputs')
        nav.get_by_role('button',name='DNS').click(); page.get_by_role('button',name='Добавить в черновик').click()
        page.get_by_label('Профиль').select_option('group'); page.get_by_label('Имя',exact=True).fill('test-group')
        page.get_by_role('button',name='Добавить в черновик').click(); page.get_by_label('Добавить сервер в группу').select_option('cloudflare-doh')
        assert page.get_by_role('button',name='Сохранить и применить').is_enabled()
        shot('dns-draft'); page.get_by_role('button',name='Отменить',exact=True).click()
        nav.get_by_role('button',name='Правила').click(); page.set_viewport_size(dict(width=390,height=844)); shot('phone-rules')
        root.locator('.su-row-open').first.click(); page.keyboard.press('Control+k'); shot('phone-search',True,True)
        assert not errors, errors
        print(f'{args.theme} / {scheme}: authenticated console clean; centered overlays, fullscreen mobile, DNS draft OK', flush=True)
        page.close()
    browser.close()
