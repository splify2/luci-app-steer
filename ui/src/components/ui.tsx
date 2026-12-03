import {Switch} from '../../vendor/andromeda/components/forms/Switch'
import {SegmentedControl as Segment} from '../../vendor/andromeda/components/forms/SegmentedControl'
import { Card as AndromedaCard } from '../../vendor/andromeda/components/core/Card'
import type { ComponentChildren, JSX } from 'preact'
import { useLayoutEffect, useRef } from 'preact/hooks'

export function Card({ children, className = '' }: { children: ComponentChildren; className?: string }) {
  return <AndromedaCard className={`su-card an-glass ${className}`} style={{background:undefined,borderColor:undefined}}>{children}</AndromedaCard>
}
export function ListRow({ children, className = '', ...props }: JSX.HTMLAttributes<HTMLLIElement>) { return <li {...props} class={`su-row ${className}`}>{children}</li> }
export function Chip({ children }: { children: ComponentChildren }) { return <span class="su-chip">{children}</span> }
export function StatusDot({ tone = 'idle', children }: { tone?: 'good' | 'bad' | 'warn' | 'idle'; children: ComponentChildren }) {
  return <span class={`su-status su-${tone}`}><i aria-hidden="true" />{children}</span>
}
export function SegmentedControl<T extends string>({ label, value, options, onChange, disabled }: {
  label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; disabled?: boolean;
}) {
  return <fieldset aria-label={label} disabled={disabled}><Segment value={value} items={options.map(([value,label])=>({value,label}))} onChange={v=>onChange(v as T)} style={{maxWidth:'100%',flexWrap:'wrap'}} /></fieldset>
}
export function Dialog({ title, children, onClose, className = '', heading }: { heading?: ComponentChildren; title: string; children: ComponentChildren; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    dialog?.querySelector<HTMLElement>('[autofocus]')?.focus()
    return () => { if (dialog?.open) dialog.close() }
  }, [])
  return <dialog ref={ref} class={`su-dialog ${className}`} aria-label={title} onKeyDown={e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();onClose()}}} onCancel={e => { e.preventDefault(); e.stopPropagation(); onClose() }}>
    <header class="su-dialog-head">{heading ?? <h2>{title}</h2>}<button type="button" onClick={onClose} aria-label="Закрыть">×</button></header>
    {children}
  </dialog>
}

export function Toggle({ checked, label, disabled, onToggle }: { checked:boolean; label:string; disabled?:boolean; onToggle:()=>void }) {
  return <span class="su-toggle-wrap" onClick={e=>e.stopPropagation()}><Switch checked={checked} label={label} disabled={disabled} onChange={onToggle}/></span>
}
