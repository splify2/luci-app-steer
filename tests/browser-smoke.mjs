// Optional real-browser smoke: PLAYWRIGHT_MODULE=/abs/node_modules/playwright-core/index.mjs
// CHROMIUM_EXECUTABLE=/abs/chromium node tests/browser-smoke.mjs /path/to/staged/payload
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const payload = process.argv[2]
assert(payload && process.env.PLAYWRIGHT_MODULE && process.env.CHROMIUM_EXECUTABLE, 'provide the staged payload, Playwright module and Chromium executable')
const { chromium } = await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE))
const resource = '/luci-static/resources/'
const files = new Map([
  [`${resource}view/steer/index.js`, 'text/javascript'],
  [`${resource}steer-ui/app.js`, 'text/javascript'],
  [`${resource}steer-ui/app.css`, 'text/css'],
])
let readonly = false
const calls = []
const html = `<!doctype html><meta charset="utf-8"><div id="view"></div><script>
const L = {env: {}, resource: p => '${resource}' + (/^(?:[a-zA-Z0-9_.%,;-]+\\/)*[a-zA-Z0-9_.%,;-]+$/.test(p) ? p : '')};
const E = (tag, attrs = {}, contents) => {const e=document.createElement(tag);for(const [k,v] of Object.entries(attrs))e.setAttribute(k,v);if(contents)e.textContent=contents;return e};
const view = {extend: resource => resource}, rpc = {declare: ({object,method,params}) => (...args) => fetch('/rpc',{method:'POST',body:JSON.stringify({object,method,args:Object.fromEntries(params.map((key,i)=>[key,args[i]]))})}).then(x=>x.json())};
fetch('${resource}view/steer/index.js').then(r=>r.text()).then(code=>new Function('view','rpc','L','E','_',code)(view,rpc,L,E,s=>s)).then(async page=>document.querySelector('#view').append(page.render(await page.load())));
</script>`
const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname
  try {
    if (path === '/') { res.setHeader('content-type', 'text/html;charset=utf-8'); res.end(html); return }
    if (path === '/rpc') {
      let body = ''; for await (const chunk of req) body += chunk
      const call = JSON.parse(body); calls.push(call)
      if (call.object === 'session') {
        assert.deepEqual(call.args,{scope:'ubus',object:'steer-ui',function:'apply'})
        res.setHeader('content-type','application/json'); res.end(JSON.stringify({access:!readonly})); return
      }
      assert.equal(call.object, 'steer-ui')
      const flags = { mode: readonly ? 'readonly_splify2' : 'preview', reasons: [], present: readonly }
      const fixture = {
        capabilities: { ...flags, core: { available: true, version: '2.3.0' }, daemon: { available: true }, features: { write: !readonly } },
        splify2_present: flags,
        status_get: { status: { outputs: [{ id: 'wan', kind: 'interface', up: true, failed: false, unavailable: false }] } },
        spec_get: { editable:true, rev: 'test', sourceFormat: 'yaml', page: { items: [{ index: 0, name: 'Пробное правило', to: 'ui_cat_youtube', out: 'wan' }, { index: 1, name: 'Второе правило', to: 'all', out: 'wan' }], next: null } },
        devices_get: { devices: [] },
        apply: { saved:true, applied:true, rev:'next' },
        objects_get: { rev: 'test', sourceFormat: 'yaml', page: { items: call.args.section === 'outputs' ? [{ id: 'wan' }] : [], next: null } },
      }[call.method]
      assert(fixture, `unexpected browser call: ${call.method}`)
      res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ ok: true, ...fixture })); return
    }
    if (files.has(path)) {
      res.setHeader('content-type', files.get(path)); res.end(await readFile(resolve(payload, 'www' + path))); return
    }
    res.writeHead(404).end()
  } catch (e) { res.writeHead(500).end(String(e)) }
})
const errors = []
let browser
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE, args: ['--no-sandbox', '--disable-dev-shm-usage'] })
  const page = await browser.newPage({ viewport: { width: 900, height: 720 } })
  page.setDefaultTimeout(7500)
  page.on('pageerror', e => errors.push(e))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  await page.getByText('Пробное правило', { exact: true }).waitFor()
  await page.getByText('Работает', { exact: true }).first().waitFor()
  const ruleRows = page.locator('.su-rule-list > li')
  await ruleRows.first().hover()
  assert.equal(await ruleRows.first().locator('.su-order-arrows').evaluate(node => getComputedStyle(node).opacity), '1')
  await page.getByRole('button', { name: 'Ниже: Пробное правило' }).click()
  assert.match(await ruleRows.first().textContent(), /Второе правило/)
  await ruleRows.nth(1).locator('.su-handle').dragTo(ruleRows.first())
  assert.match(await ruleRows.first().textContent(), /Пробное правило/)
  assert.match(await page.locator('.steer-ui').evaluate(node => getComputedStyle(node).fontFamily), /Onest/)
  await page.getByRole('button', { name: 'Открыть редактор: Пробное правило' }).click()
  await page.getByRole('region', { name: 'Правило №1', exact: true }).waitFor()
  await page.keyboard.press('Control+k')
  const modal = page.getByRole('dialog', { name: 'Найти сайт или IP', exact: true })
  const search = modal.getByRole('searchbox')
  assert(await search.evaluate(node => node === document.activeElement))
  await search.fill('youtube.com')
  await modal.getByRole('button', { name: 'Состав: YouTube' }).click()
  await modal.getByText('youtube.com', { exact: true }).waitFor()
  assert.equal(await modal.getByRole('switch', { name: 'YouTube' }).getAttribute('aria-checked'),'true')
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  await page.getByText('Готово', { exact:true }).click()
  await page.getByRole('switch', { name:'Включено: Пробное правило' }).click()
  await page.getByRole('button',{name:'Сохранить и применить'}).click()
  await page.getByText('Правила применены.').waitFor()
  assert.deepEqual(calls.find(c=>c.method==='apply').args,{draft_ops:[{op:'enable',id:0,enabled:false}],rev:'test'})
  await page.setViewportSize({width:390,height:844})
  await page.getByRole('button',{name:'Открыть редактор: Пробное правило'}).click()
  const mobile = page.getByRole('dialog',{name:'Правило №1'})
  assert.deepEqual(await mobile.boundingBox(),{x:0,y:0,width:390,height:844})
  const done=mobile.getByRole('button',{name:'Готово'})
  assert((await done.boundingBox()).y > 760)
  await mobile.getByText('Расширенное',{exact:true}).click()
  assert((await done.boundingBox()).y > 760)
  await mobile.getByRole('button',{name:'Отмена'}).click()
  await page.getByLabel('Действия: Пробное правило').click()
  await page.getByRole('button',{name:'Переместить ниже: Пробное правило'}).click()
  assert.match(await ruleRows.first().textContent(), /Второе правило/)
  await page.getByRole('button',{name:'Отменить'}).click()
  readonly = true
  await page.getByRole('button', { name: 'Обновить' }).click()
  await page.getByText(/^Только просмотр: установлен splify2/).waitFor()
  await page.getByRole('button', { name: 'Просмотреть: Пробное правило' }).click()
  assert(await page.getByRole('switch', { name: 'YouTube' }).isDisabled())
  await page.evaluate(() => { window.savedSteer = document.querySelector('#view > div'); window.savedSteer.remove() })
  await page.waitForFunction(() => window.savedSteer.childNodes.length === 0)
  assert.deepEqual(errors, [])
  assert.equal(calls.filter(({method})=>method==='apply').length,1)
  console.log('Chromium: loaded LuCI assets, searched selected services, saved with revision, verified the mobile editor and readonly mode')
} finally { await browser?.close(); server.close() }
