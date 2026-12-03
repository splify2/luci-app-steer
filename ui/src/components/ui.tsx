import type { ComponentChildren, JSX } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

export function Card({ children, className = '' }: { children: ComponentChildren; className?: string }) {
  return <section class={`su-card ${className}`}>{children}</section>
}
export function ListRow({ children, className = '', ...props }: JSX.HTMLAttributes<HTMLLIElement>) { return <li {...props} class={`su-row ${className}`}>{children}</li> }
export function Chip({ children }: { children: ComponentChildren }) { return <span class="su-chip">{children}</span> }
export function StatusDot({ tone = 'idle', children }: { tone?: 'good' | 'bad' | 'warn' | 'idle'; children: ComponentChildren }) {
  return <span class={`su-status su-${tone}`}><i aria-hidden="true" />{children}</span>
}
export function SegmentedControl<T extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return <div class="su-segment" role="group" aria-label={label}>{options.map(([id, title]) =>
    <button type="button" key={id} disabled={disabled} aria-pressed={id === value} onClick={() => onChange(id)}>{title}</button>)}</div>
}
export function Dialog({ title, children, onClose, className = '' }: { title: string; children: ComponentChildren; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLElement>('[autofocus]')?.focus()
    return () => { if (dialog?.open) dialog.close() }
  }, [])
  return <dialog ref={ref} class={`su-dialog ${className}`} aria-label={title} onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose() }}>
    <header class="su-dialog-head"><h2>{title}</h2><button type="button" onClick={onClose} aria-label="Закрыть">×</button></header>
    {children}
  </dialog>
}
