import { render } from 'preact'
import { App } from './App'
import { createRpc, type Transport } from './rpc'
import './style.css'

export function mount(node: HTMLElement, bridge: Transport) {
  render(<App rpc={createRpc(bridge)} />, node)
  return () => render(null, node)
}
