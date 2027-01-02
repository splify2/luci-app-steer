import { cancelForm, formDirty, getStore } from './store'
import { askConfirm } from './ui/kit'

/** Уйти из формы без «Готово»: правки отменяются, о непустых — вопрос. Пока форма применяется, остаёмся. */
export function leaveForm(go: () => void) {
  if (getStore().applying && formDirty()) return
  if (!formDirty()) { cancelForm(); go(); return }
  void askConfirm('Правки в этой форме не сохранены.', { title: 'Отменить изменения?', ok: 'Отменить изменения', cancel: 'Остаться', danger: true })
    .then((ok) => { if (ok) { cancelForm(); go() } })
}
