import { render } from 'preact'
import { App } from './App'
import { createRpc, type Transport } from './rpc'
// Register embedded fonts on the document; theme and component CSS never leave the shadow tree.
import '../vendor/andromeda/tokens/fonts.css'
import layout from './style.css?inline'
import fonts from "../vendor/andromeda/tokens/fonts.css?raw"
import tokens from './tokens.css?inline'

export function mount(node: HTMLElement, bridge: Transport) {
  const shadow = node.attachShadow({mode:'open'})
  const style = document.createElement('style')
  style.textContent = fonts.slice(fonts.lastIndexOf(':root')).replace(':root','.steer-ui') + tokens.replace(/:root\b/g,'.steer-ui') + '\n' + layout
  const host = document.createElement('div')
  shadow.append(style,host)
  const scheme = matchMedia('(prefers-color-scheme: dark)')
  const sync = () => {
    const html = document.documentElement
    const mode = html.getAttribute('data-darkmode') ?? html.getAttribute('data-theme')
    host.firstElementChild?.setAttribute('data-theme', mode==='true'||mode==='dark'||(!mode&&scheme.matches)?'dark':'light')
  }
  render(<App rpc={createRpc(bridge)} />,host); sync()
  const observer = new MutationObserver(sync)
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-darkmode','data-theme']})
  scheme.addEventListener('change',sync)
  return () => { observer.disconnect(); scheme.removeEventListener('change',sync); render(null,host); shadow.replaceChildren() }
}
