import type { ComponentChildren, JSX } from 'preact'
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { createPortal } from 'preact/compat'
import { Icon } from '../icons'
import { logoOf } from '../icon-data'
import type { Tone } from '../model'

export function Page({ title, sub, actions, children }: { title: ComponentChildren; sub?: ComponentChildren; actions?: ComponentChildren; children: ComponentChildren }) {
  return (
    <>
      <div class="sr-page-head">
        <div><h1 class="sr-page-title">{title}</h1>{sub && <p class="sr-page-sub">{sub}</p>}</div>
        {actions && <div class="sr-page-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{actions}</div>}
      </div>
      {children}
    </>
  )
}

export function Block({ title, count, note, actions, children, class: cls = '' }: { title?: ComponentChildren; count?: number; note?: ComponentChildren; actions?: ComponentChildren; children: ComponentChildren; class?: string }) {
  return (
    <section class={`sr-block an-glass ${cls}`}>
      {(title || actions) && (
        <div class="sr-block-head">
          <div>
            {title && <h2 class="sr-block-title">{title}{count !== undefined && <span class="sr-count">{count}</span>}</h2>}
            {note && <p class="sr-block-note" style={{ marginTop: 3 }}>{note}</p>}
          </div>
          {actions && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>{actions}</div>}
        </div>
      )}
      {children}
    </section>
  )
}

export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button type="button" role="switch" class="sr-switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={(e) => { e.stopPropagation(); onChange(!on) }} />
}

export function Seg<T extends string>({ value, options, onChange, full, disabled }: { value: T; options: { v: T; label: ComponentChildren }[]; onChange: (v: T) => void; full?: boolean; disabled?: boolean }) {
  return (
    <div class={`sr-seg${full ? ' full' : ''}`} role="group">
      {options.map((o) => <button type="button" key={o.v} aria-pressed={o.v === value} disabled={disabled} onClick={() => onChange(o.v)}>{o.label}</button>)}
    </div>
  )
}

/** Лампа состояния. Цвет — не единственный признак: с label точку читает и экранный диктор. */
export const Dot = ({ tone, label }: { tone: Tone; label?: string }) =>
  <span class={`sr-dot ${tone === 'idle' ? '' : tone}`} title={label} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
export const State = ({ tone, text }: { tone: Tone; text: string }) => <span class={`sr-state ${tone === 'idle' ? 'sr-muted' : tone}`}><Dot tone={tone} />{text}</span>

export function SvcIco({ color, mark, sm }: { color: string; mark: string; sm?: boolean }) {
  const l = logoOf(mark)
  // Цвет только у настоящего логотипа сервиса; буквенная заглушка нейтральная, чтобы цвет что-то значил.
  return <span class={`sr-ico${sm ? ' sm' : ''}${l ? ' logo' : ' mono'}`} style={l ? { background: color } : undefined} aria-hidden="true">
    {l ? <svg viewBox="0 0 24 24">{l.w
      ? <path d={l.d} fill="none" stroke="currentColor" stroke-width={l.w} stroke-linecap="round" stroke-linejoin="round" />
      : <path d={l.d} fill="currentColor" fill-rule={l.evenodd ? 'evenodd' : undefined} />}</svg> : mark}
  </span>
}

export function Btn({ children, kind, sm, icon, ...rest }: { kind?: 'primary' | 'danger' | 'ghost'; sm?: boolean; icon?: string } & JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" class={`sr-btn${kind ? ' ' + kind : ''}${sm ? ' sm' : ''}`} {...rest}>{icon && <Icon name={icon} size={16} />}{children}</button>
}
export function IconBtn({ icon, label, ...rest }: { icon: string; label: string } & JSX.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" class="sr-icon-btn" aria-label={label} title={label} {...rest}><Icon name={icon} size={16} /></button>
}

export function Field({ label, hint, children }: { label: ComponentChildren; hint?: ComponentChildren; children: ComponentChildren }) {
  return <label class="sr-field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
/** Подпись к группе элементов (сегменты, несколько кнопок): не <label>, у неё нет одного поля. */
export function Group({ label, hint, children }: { label: ComponentChildren; hint?: ComponentChildren; children: ComponentChildren }) {
  return <div class="sr-field" role="group" aria-label={typeof label === 'string' ? label : undefined}><span>{label}</span>{children}{hint && <small>{hint}</small>}</div>
}
/** Поле со списком (адреса через запятую, строки маршрутов). Пока в поле фокус, показан текст как он
 *  введён: иначе запятая или перевод строки пропадали бы при каждом нажатии. Наружу — разобранный список,
 *  пустой список приходит как undefined. rows — многострочное поле, элементы по строкам. */
export function ListText({ value, onChange, rows, ...rest }: { value: string[]; onChange: (v: string[] | undefined) => void; rows?: number; class?: string; disabled?: boolean; placeholder?: string; 'aria-label'?: string }) {
  const [raw, setRaw] = useState<string | null>(null)
  const sep = rows ? /\n/ : /[\s,]+/
  const put = (t: string) => { setRaw(t); const v = t.split(sep).map((x) => x.trim()).filter(Boolean); onChange(v.length ? v : undefined) }
  const shown = raw ?? value.join(rows ? '\n' : ', ')
  return rows
    ? <textarea {...rest} rows={rows} value={shown} onInput={(e) => put(e.currentTarget.value)} onBlur={() => setRaw(null)} />
    : <input {...rest} value={shown} onInput={(e) => put(e.currentTarget.value)} onBlur={() => setRaw(null)} />
}
/** Поле, которое сохраняет значение, только когда оно правильное (ok). Недописанный текст остаётся на
 *  экране, пока в поле фокус, и не сбрасывается обновлением состояния роутера. */
export function CheckedText({ value, ok, onChange, ...rest }: { value: string; ok: (v: string) => boolean; onChange: (v: string) => void; class?: string; disabled?: boolean; placeholder?: string }) {
  const [raw, setRaw] = useState<string | null>(null)
  const bad = raw !== null && !ok(raw.trim())
  return <input {...rest} aria-invalid={bad || undefined} value={raw ?? value} onInput={(e) => { const t = e.currentTarget.value; setRaw(t); if (ok(t.trim())) onChange(t.trim()) }} onBlur={() => setRaw(null)} />
}
/** Закрыть всплывающее (меню, список) по клику вне ref и по Escape. */
export function useDismiss(open: boolean, close: () => void, ref: { current: HTMLElement | null }, keep?: string) {
  useLayoutEffect(() => {
    if (!open) return
    const out = (e: Event) => { if (!ref.current?.contains(e.target as Node) && !(keep && (e.target as Element).closest?.(keep))) close() }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); close() } }
    document.addEventListener('pointerdown', out, true); document.addEventListener('keydown', esc, true)
    return () => { document.removeEventListener('pointerdown', out, true); document.removeEventListener('keydown', esc, true) }
  }, [open])
}
export function Row({ label, hint, children }: { label: ComponentChildren; hint?: ComponentChildren; children: ComponentChildren }) {
  return <div class="sr-row"><div class="sr-row-label">{label}{hint && <small>{hint}</small>}</div><div>{children}</div></div>
}

let modalSeq = 0
const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
export function Modal({ title, onClose, children, wide }: { title: ComponentChildren; onClose: () => void; children: ComponentChildren; wide?: boolean }) {
  const [id] = useState(() => `sr-modal-${++modalSeq}`)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { onClose(); return }
      // Tab не уходит из окна на страницу под ним.
      if (e.key !== 'Tab' || !box.current) return
      const f = [...box.current.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!f.length) return
      const first = f[0], last = f[f.length - 1], at = document.activeElement
      if (e.shiftKey && (at === first || !box.current.contains(at))) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && (at === last || !box.current.contains(at))) { e.preventDefault(); first.focus() }
    }
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  useEffect(() => {
    // Фокус — в окно при открытии и обратно на кнопку, которая его открыла, при закрытии.
    const back = document.activeElement as HTMLElement | null
    box.current?.focus({ preventScroll: true })
    return () => { if (back?.isConnected) back.focus() }
  }, [])
  const root = document.querySelector('.sr') as HTMLElement | null
  const node = (
    <div class="sr-modal-wrap" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div class="sr-modal" role="dialog" aria-modal="true" aria-labelledby={id} tabIndex={-1} ref={box} style={wide ? { width: 'min(860px, 100%)' } : undefined}>
        <div class="sr-modal-head"><span id={id}>{title}</span><button type="button" class="sr-icon-btn" aria-label="Закрыть" onClick={onClose}><Icon name="x" size={16} /></button></div>
        {children}
      </div>
    </div>
  )
  /* Портал в корень панели (а не в body): там живут токены темы и изоляция стилей. position: fixed
   * у окна — от окна браузера, потому что у предков нет transform/backdrop-filter. */
  return root ? createPortal(node, root) : node
}

export type ConfirmOpts = { title?: string; ok?: string; cancel?: string; danger?: boolean }
let confirmRunner: ((text: string, opts?: ConfirmOpts) => Promise<boolean>) | null = null

/** Диалог подтверждения в стиле панели (с фокусом и Esc). Вне смонтированного App — запасной window.confirm. */
export function askConfirm(text: string, opts?: ConfirmOpts): Promise<boolean> {
  if (confirmRunner) return confirmRunner(text, opts)
  return Promise.resolve(window.confirm(text))
}

export function ConfirmHost() {
  const [req, setReq] = useState<{ text: string; opts?: ConfirmOpts; resolve: (v: boolean) => void } | null>(null)
  const active = useRef<{ resolve: (v: boolean) => void } | null>(null)
  useLayoutEffect(() => {
    const queue: { text: string; opts?: ConfirmOpts; resolve: (v: boolean) => void }[] = []
    const next = () => {
      if (active.current) return
      const item = queue.shift() ?? null
      active.current = item
      setReq(item)
    }
    const prev = confirmRunner
    confirmRunner = (text, opts) => new Promise<boolean>((resolve) => {
      queue.push({ text, opts, resolve })
      next()
    })
    // Связка с очередью через ref, чтобы закрытие переходило к следующему запросу.
    doneRef.current = (v: boolean) => {
      const cur = active.current
      if (!cur) return
      active.current = null
      setReq(null)
      cur.resolve(v)
      next()
    }
    return () => {
      confirmRunner = prev
      doneRef.current = () => {}
      if (active.current) { active.current.resolve(false); active.current = null }
      while (queue.length) queue.shift()!.resolve(false)
    }
  }, [])
  const doneRef = useRef<(v: boolean) => void>(() => {})
  if (!req) return null
  return (
    <Modal title={req.opts?.title ?? 'Подтверждение'} onClose={() => doneRef.current(false)}>
      <p class="sr-small" style={{ margin: '0 0 16px', whiteSpace: 'pre-line' }}>{req.text}</p>
      <div class="sr-modal-actions">
        <Btn kind="ghost" onClick={() => doneRef.current(false)}>{req.opts?.cancel ?? 'Отмена'}</Btn>
        <Btn kind={req.opts?.danger ? 'danger' : 'primary'} onClick={() => doneRef.current(true)}>{req.opts?.ok ?? 'Продолжить'}</Btn>
      </div>
    </Modal>
  )
}

export const Spin = ({ size, decorative, style }: { size?: number; decorative?: boolean; style?: JSX.CSSProperties } = {}) => {
  const px = size ?? 16
  const sz = size ? { width: size, height: size, minWidth: size, minHeight: size, ...style } : style
  return (
    <svg class="sr-spin" width={px} height={px} viewBox="0 0 16 16" fill="none" style={sz}
      aria-hidden={decorative ? 'true' : undefined} aria-label={decorative ? undefined : 'Загрузка'}>
      <circle class="sr-spin-track" cx="8" cy="8" r="6.5" stroke-width="2" />
      <path class="sr-spin-arc" d="M8 1.5A6.5 6.5 0 0 1 14.5 8" stroke-width="2" stroke-linecap="round" />
    </svg>
  )
}
export const Empty = ({ children }: { children: ComponentChildren }) => <div class="sr-empty">{children}</div>

/** Поле для ссылки или профиля с секретами: ввод скрыт, вставленный многострочный профиль показан точками,
 *  вставка идёт сразу в onText, мимо поля (так перевод строки в профиле не теряется). */
export function SecretField({ label, hint, placeholder, value, masked, disabled, onText }: {
  label: ComponentChildren; hint?: ComponentChildren; placeholder?: string; value: string; masked?: boolean; disabled?: boolean; onText: (t: string) => void
}) {
  return <Field label={label} hint={hint}>
    <input type="password" autoComplete="new-password" spellcheck={false} disabled={disabled}
      placeholder={placeholder} value={masked ? '••••••••' : value}
      onPaste={(e) => { if (e.clipboardData) { e.preventDefault(); onText(e.clipboardData.getData('text/plain')) } }}
      onInput={(e) => onText(e.currentTarget.value)} />
  </Field>
}
/** «Выбрать файл»: читает текст файла не больше max байт. Слишком большой или нечитаемый — onError. */
export function FileTextBtn({ accept, max, disabled, onText, onError, onBusy }: {
  accept?: string; max: number; disabled?: boolean; onText: (t: string) => void; onError: (m: string) => void; onBusy?: (b: boolean) => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  const read = async (f?: File) => {
    if (!f) return
    onText('')
    if (f.size > max) { onError(`Файл больше ${max >= 1048576 ? `${Math.round(max / 1048576)} МиБ` : `${Math.round(max / 1024)} КиБ`}.`); return }
    onBusy?.(true)
    try { onText(await f.text()) } catch { onError('Не удалось прочитать файл.') } finally { onBusy?.(false) }
  }
  return <>
    <input hidden ref={ref} type="file" accept={accept} onInput={(e) => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} />
    <Btn sm icon="upload" disabled={disabled} onClick={() => ref.current?.click()}>Выбрать файл</Btn>
  </>
}
