// React uses an object-valued style prop; Preact additionally permits strings.
export * from 'preact/compat'
import type { HTMLAttributes as Attributes, CSSProperties } from 'preact/compat'
export type HTMLAttributes<T> = Omit<Attributes<T>, 'style'> & {style?:CSSProperties}
export type {ReactNode, CSSProperties, ElementType} from 'preact/compat'
