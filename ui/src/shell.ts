/* Где живёт панель: во вкладке LuCI или в отдельной мобильной странице /mobile/ (PWA).
 * В PWA своя шапка и боковая панель вместо нижних вкладок и выход из сессии. */
export type Pwa = { logout: () => void }
let pwa: Pwa | null = null
export const setPwa = (p: Pwa | null) => { pwa = p }
export const getPwa = () => pwa
