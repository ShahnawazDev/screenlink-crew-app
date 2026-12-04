/**
 * A stand-in for the host's `@kirocrew/app-sdk/ui`: plain elements with the roles and labels the
 * host components render, so a test finds them the way a person would.
 */
import { forwardRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react'

export function Card({ children, ...rest }: { children?: ReactNode } & Record<string, unknown>) {
  return <section {...rest}>{children}</section>
}

export function CardTitle({ children }: { children?: ReactNode }) {
  return <h3>{children}</h3>
}

export const Btn = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { danger?: boolean; primary?: boolean; busy?: boolean }>(
  function Btn({ danger: _danger, primary: _primary, busy, ...rest }, ref) {
    return <button ref={ref} aria-busy={busy || undefined} {...rest} />
  },
)

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(props, ref) {
  return <input ref={ref} {...props} />
})

export function Badge({ children, variant }: { children: ReactNode; variant: string }) {
  return <span data-variant={variant}>{children}</span>
}

export function StatCard({ label, value }: { label: string; value?: string | number | null }) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: ReactNode; subtitle?: string; actions?: ReactNode }) {
  return (
    <header>
      <h1>{title}</h1>
      {subtitle ? <p>{subtitle}</p> : null}
      {actions}
    </header>
  )
}

export function EmptyState({ title, subtitle }: { icon: ReactNode; title: string; subtitle?: string }) {
  return (
    <div>
      <div>{title}</div>
      {subtitle ? <div>{subtitle}</div> : null}
    </div>
  )
}

export function SegmentedControl<T extends string>({
  segments,
  value,
  onChange,
  ariaLabel,
}: {
  segments: { key: T; label: string }[]
  value: T
  onChange: (v: T) => void
  ariaLabel?: string
}) {
  return (
    <div role="radiogroup" aria-label={ariaLabel}>
      {segments.map((s) => (
        <button key={s.key} type="button" role="radio" aria-checked={s.key === value} onClick={() => onChange(s.key)}>
          {s.label}
        </button>
      ))}
    </div>
  )
}

export function ErrorNotice({ message, title, onDismiss }: { message?: string | null; title?: string; onDismiss?: () => void }) {
  if (!message && !title) return null
  return (
    <div role="alert">
      {title ? <strong>{title}</strong> : null}
      {message ? <span>{message}</span> : null}
      {onDismiss ? (
        <button type="button" onClick={onDismiss}>
          Dismiss
        </button>
      ) : null}
    </div>
  )
}
