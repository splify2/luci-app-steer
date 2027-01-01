import { render } from 'preact'
import './app.css'
import App from './App'
import { setBridge, type Bridge } from './rpc'
import { getStore, onStore } from './store'
import { setPwa, type Pwa } from './shell'
import { mobile as startMobile } from './mobile/Mobile'

/* Тема — от страницы LuCI: тёмная, если фон страницы тёмный (bootstrap-dark, argon-dark, material). */
function syncTheme(root: HTMLElement) {
  const bg = getComputedStyle(document.body).backgroundColor
  const m = bg.match(/\d+(\.\d+)?/g)
  let dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
  if (m && m.length >= 3 && !(m.length >= 4 && Number(m[3]) === 0)) dark = (Number(m[0]) * 299 + Number(m[1]) * 587 + Number(m[2]) * 114) / 1000 < 128
  root.dataset.theme = dark ? 'dark' : 'light'
  root.classList.toggle('dark', dark)
}

/* Подложка во всю ширину области содержимого LuCI: контейнер темы держит поля по бокам
 * (bootstrap — 32px у #maincontent), а панель — приложение, ей нужен весь экран. */
function syncBleed(root: HTMLElement) {
  const host = root.parentElement
  if (!host) return
  const box = (document.querySelector('#maincontent') as HTMLElement | null) ?? host
  const cs = getComputedStyle(box)
  const narrow = window.innerWidth <= 900
  root.style.setProperty('--sr-bleed-l', narrow ? `-${cs.paddingLeft}` : '0px')
  root.style.setProperty('--sr-bleed-r', narrow ? `-${cs.paddingRight}` : '0px')
}

export function mount(node: HTMLElement, bridge: Bridge, opts?: { pwa?: Pwa }): () => void {
  setPwa(opts?.pwa ?? null)
  setBridge(bridge)
  const root = document.createElement('div')
  root.className = 'sr an-root'
  node.appendChild(root)
  syncTheme(root); syncBleed(root)
  const obs = new MutationObserver(() => syncTheme(root))
  obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'data-darkmode'] })
  obs.observe(document.body, { attributes: true, attributeFilter: ['class', 'style'] })
  const onResize = () => syncBleed(root)
  window.addEventListener('resize', onResize)
  // The LuCI view draws a splash before this bundle loads. Keep it until the first
  // state (or error) arrives, then fade it out instead of flashing a spinner.
  const cover = node.querySelector<HTMLElement>(':scope > .sr-splash')
  let off = () => {}
  if (cover) {
    root.hidden = true
    const reveal = () => {
      if (getStore().loading) return
      off(); root.hidden = false
      cover.remove()
    }
    off = onStore(reveal)
    queueMicrotask(reveal)
    window.setTimeout(() => { if (cover.isConnected) { root.hidden = false; cover.remove(); off() } }, 15000)
  }
  render(<App />, root)
  return () => { off(); cover?.remove(); render(null, root); obs.disconnect(); window.removeEventListener('resize', onResize); root.remove() }
}

/** Страница /mobile/ (PWA). Экспорт, а не только поле window: сборка IIFE присваивает SteerLuci экспорты модуля. */
export function mobile(node: HTMLElement) { startMobile(node, mount) }

;(window as unknown as { SteerLuci: unknown }).SteerLuci = { mount, mobile }
