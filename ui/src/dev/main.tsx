import { mount } from '../index'
import { bridge } from './mock'
if (new URLSearchParams(location.search).has('z2')) sessionStorage.setItem('steer-ui:section','zapret2')
/* ?pwa — подача мобильного приложения (/mobile/): своя шапка и боковое меню. */
const q = new URLSearchParams(location.search)
mount(document.getElementById('view')!, bridge, q.has('pwa') ? { pwa: { logout: () => {} } } : undefined)
