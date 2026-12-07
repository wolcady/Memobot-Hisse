import { ChevronDown, Inbox, LoaderCircle, X } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { periodLabels } from '../data/format'
import type { Period, Tone } from '../data/types'

export const signalNote = 'Puan ve güven, sistemin kayıtlı ölçütlere uyumunu gösterir; kâr etme olasılığı değildir.'

export function ToneIcon({ icon: Icon, tone, size = 17 }: { icon: LucideIcon; tone: Tone; size?: number }) {
  return <span className={`tone-icon tone-${tone}`}><Icon size={size} strokeWidth={1.8} aria-hidden="true" /></span>
}

export function Badge({ tone = 'muted', dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return <span className={`badge tone-${tone}`}>{dot && <span className="status-dot" />}{children}</span>
}

export function PageHeader({ title, description, eyebrow, actions }: {
  title: string; description?: string; eyebrow?: ReactNode; actions?: ReactNode
}) {
  return (
    <header className="page-header">
      <div>
        {eyebrow && <div className="page-eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </header>
  )
}

export function PanelHeading({ title, description, actions }: {
  title: string; description?: string; actions?: ReactNode
}) {
  return (
    <div className="panel-heading">
      <div>
        <h2>{title}</h2>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="panel-actions">{actions}</div>}
    </div>
  )
}

export function PeriodToggle({ value, onChange, disabled }: { value: Period; onChange: (value: Period) => void; disabled?: boolean }) {
  return (
    <div className="segments" role="group" aria-label="Analiz görünümü">
      {(['daily', 'weekly'] as const).map((period) => (
        <button key={period} type="button" aria-pressed={period === value} onClick={() => onChange(period)} disabled={disabled}>
          {periodLabels[period]}
        </button>
      ))}
    </div>
  )
}

export type Option<T extends string = string> = { value: T; label: string }

export function Select<T extends string>({ value, options, onChange, label, className, disabled }: {
  value: T; options: Option<T>[]; onChange: (value: T) => void; label?: string; className?: string; disabled?: boolean
}) {
  return (
    <span className={`select-wrap ${className ?? ''}`}>
      <select value={value} onChange={(event) => onChange(event.target.value as T)} aria-label={label} disabled={disabled}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown size={14} aria-hidden="true" />
    </span>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}

export function Switch({ checked, onToggle, label, description, disabled }: {
  checked: boolean; onToggle: () => void; label: string; description?: string; disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="switch-row">
      <div>
        <label htmlFor={id}>{label}</label>
        {description && <p id={`${id}-description`}>{description}</p>}
      </div>
      <button id={id} type="button" role="switch" aria-checked={checked} aria-label={label}
        aria-describedby={description ? `${id}-description` : undefined} className="switch" onClick={onToggle} disabled={disabled}>
        <span />
      </button>
    </div>
  )
}

export function EmptyState({ title, description, icon = Inbox, tone = 'muted', action, compact = false }: {
  title: string; description?: string; icon?: LucideIcon; tone?: Tone; action?: ReactNode; compact?: boolean
}) {
  return (
    <div className={`empty-state ${compact ? 'compact' : ''}`}>
      <ToneIcon icon={icon} tone={tone} size={23} />
      <h3>{title}</h3>
      {description && <p>{description}</p>}
      {action}
    </div>
  )
}

export function LoadingState({ text }: { text: string }) {
  return <div className="loading-state" role="status"><LoaderCircle className="spin" size={21} /><span>{text}</span></div>
}

export function NameDialog({ title, label, placeholder, submitLabel, onSave, onClose }: {
  title: string; label: string; placeholder: string; submitLabel: string; onSave: (value: string) => string; onClose: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const [name, setName] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    ref.current?.showModal()
  }, [])

  return (
    <dialog ref={ref} className="name-dialog" aria-labelledby={id} onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) ref.current?.close() }}>
      <form onSubmit={(event) => {
        event.preventDefault()
        const trimmed = name.trim()
        const result = trimmed ? onSave(trimmed) : 'Bir ad girin.'
        if (result) setError(result)
        else ref.current?.close()
      }}>
        <div className="dialog-heading">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-button" aria-label="Kapat" onClick={() => ref.current?.close()}><X size={17} /></button>
        </div>
        <Field label={label}>
          <input autoFocus value={name} onChange={(event) => { setName(event.target.value); setError('') }} maxLength={42} placeholder={placeholder} required />
        </Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="button secondary" onClick={() => ref.current?.close()}>Vazgeç</button>
          <button type="submit" className="button primary">{submitLabel}</button>
        </div>
      </form>
    </dialog>
  )
}
