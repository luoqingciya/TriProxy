/*
 * TriProxy — a modern multi-core proxy client.
 * Copyright (C) 2026 luoqingci
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * This program is free software: you can redistribute it and/or modify it under
 * the terms of the GNU General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later
 * version. It is distributed in the hope that it will be useful, but WITHOUT ANY
 * WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
 * PARTICULAR PURPOSE. See LICENSE for the full text.
 *
 * Additional terms under GNU GPL v3 section 7 apply: see ADDITIONAL-TERMS.md.
 */

import { ChevronDown } from 'lucide-react'
import type { ButtonHTMLAttributes, ReactNode } from 'react'

import type { CoreState } from '../types'

export function Card({
  children,
  className = '',
  interactive = false,
  active = false,
}: {
  children: ReactNode
  className?: string
  interactive?: boolean
  active?: boolean
}) {
  const base = 'rounded-2xl border bg-panel p-5 shadow-card transition-all duration-200'
  const borderClass = active
    ? 'border-accent/50 shadow-glow'
    : interactive
      ? 'border-line hover:border-line-strong hover:bg-panel-2 hover:shadow-card-hover'
      : 'border-line'
  return <div className={`${base} ${borderClass} ${className}`}>{children}</div>
}

export function StatCard({
  icon,
  label,
  value,
  sublabel,
  action,
  tone = 'neutral',
  className = '',
}: {
  icon: ReactNode
  label: string
  value: ReactNode
  sublabel?: ReactNode
  action?: ReactNode
  tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger'
  className?: string
}) {
  const iconTone: Record<typeof tone, string> = {
    neutral: 'bg-panel-2 text-muted border-line',
    accent: 'bg-accent-soft text-accent border-accent/20',
    success: 'bg-success-soft text-success border-success/20',
    warn: 'bg-warn-soft text-warn border-warn/20',
    danger: 'bg-danger-soft text-danger border-danger/20',
  }
  return (
    <Card className={`flex min-w-0 flex-col justify-between p-4 ${className}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${iconTone[tone]}`}
          >
            {icon}
          </span>
          <span className="truncate text-[12px] font-medium text-muted">{label}</span>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="mt-3 truncate text-[20px] leading-tight font-semibold tracking-tight text-fg tabular">
        {value}
      </div>
      {sublabel && (
        <div className="mt-1.5 truncate text-[11.5px] text-faint tabular">{sublabel}</div>
      )}
    </Card>
  )
}

export function SectionTitle({
  title,
  hint,
  action,
}: {
  title: string
  hint?: string
  action?: ReactNode
}) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-[12.5px] font-semibold tracking-wider text-muted uppercase">
          {title}
        </h2>
        {hint && <p className="mt-1 text-[12.5px] leading-relaxed text-faint">{hint}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  )
}

type ButtonVariant = 'primary' | 'ghost' | 'danger'

export function Button({
  variant = 'ghost',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }) {
  const base =
    'inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-3.5 py-2 text-[13px] font-medium transition-all duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45'
  const variants: Record<ButtonVariant, string> = {
    primary: 'bg-accent text-white shadow-sm hover:brightness-110',
    ghost: 'border border-line bg-panel-2/70 text-fg hover:border-line-strong hover:bg-panel-hover',
    danger: 'border border-line bg-panel-2/70 text-danger hover:border-danger/40 hover:bg-danger-soft',
  }
  return (
    <button className={`${base} ${variants[variant]} ${className}`} {...rest}>
      {children}
    </button>
  )
}

export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  disabled,
  className = '',
  size = 'md',
}: {
  value: T
  options: readonly { value: T; label: string; icon?: ReactNode }[]
  onChange: (next: T) => void
  disabled?: boolean
  className?: string
  size?: 'sm' | 'md'
}) {
  const pad = size === 'sm' ? 'px-2.5 py-1 text-[12px]' : 'px-3 py-1.5 text-[12.5px]'
  return (
    <div
      className={`inline-flex max-w-full flex-wrap items-center gap-1 rounded-xl border border-line bg-panel-2 p-1 ${className}`}
    >
      {options.map((opt) => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-50 ${pad} ${
              active
                ? 'bg-panel text-accent shadow-sm ring-1 ring-line'
                : 'text-muted hover:text-fg'
            }`}
          >
            {opt.icon}
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

export function Toggle({
  checked,
  onChange,
  disabled,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-45 ${
        checked ? 'bg-accent shadow-[0_0_12px_rgba(124,108,255,0.35)]' : 'bg-line-strong'
      }`}
    >
      <span
        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
          checked ? 'translate-x-[22px]' : 'translate-x-0.5'
        }`}
      />
    </button>
  )
}

export function SettingRow({
  title,
  hint,
  children,
}: {
  title: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-line py-3.5 first:pt-0 last:border-b-0 last:pb-0 sm:flex-nowrap">
      <div className="min-w-0 flex-1">
        <div className="text-[13.5px] font-medium text-fg">{title}</div>
        {hint && <div className="mt-0.5 text-[12px] leading-relaxed text-faint">{hint}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

const STATE_COLOR: Record<CoreState, string> = {
  running: 'bg-success',
  starting: 'bg-warn',
  stopping: 'bg-warn',
  stopped: 'bg-faint',
  failed: 'bg-danger',
}

export function StateDot({ state }: { state: CoreState }) {
  const pulse = state === 'running' || state === 'starting'
  return (
    <span className="relative flex h-2 w-2 shrink-0">
      {pulse && (
        <span
          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${STATE_COLOR[state]}`}
        />
      )}
      <span
        className={`relative inline-flex h-2 w-2 rounded-full ${STATE_COLOR[state]}`}
      />
    </span>
  )
}

export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode
  tone?: 'neutral' | 'accent' | 'success' | 'warn' | 'danger'
}) {
  const tones = {
    neutral: 'border-line bg-panel-2 text-muted',
    accent: 'border-accent/30 bg-accent-soft text-accent',
    success: 'border-success/30 bg-success-soft text-success',
    warn: 'border-warn/30 bg-warn-soft text-warn',
    danger: 'border-danger/30 bg-danger-soft text-danger',
  }
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${tones[tone]}`}
    >
      {children}
    </span>
  )
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
      <p className="text-[13.5px] text-faint">{children}</p>
    </div>
  )
}

export function FilterChip({
  active,
  onClick,
  label,
}: {
  active: boolean
  onClick: () => void
  label: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-[12px] font-medium transition-all duration-150 ${
        active ? 'bg-accent-soft text-accent shadow-xs' : 'text-muted hover:bg-panel-hover hover:text-fg'
      }`}
    >
      {label}
    </button>
  )
}

/**
 * A `<select>` that keeps the app's colours on every platform.
 *
 * A bare `<select>` is drawn by the platform, not by the page: on Linux
 * (WebKitGTK) it paints a light GTK widget with the page's text colour, which in
 * the dark theme means light text on a light background — the selected value
 * becomes unreadable. `appearance: none` plus our own chevron makes the closed
 * control ours to style; `color-scheme` (set in styles.css) tells the engine to
 * render the popup list dark as well.
 */
export function Select({
  value,
  onChange,
  children,
  className = '',
}: {
  value: string
  onChange: (value: string) => void
  children: ReactNode
  className?: string
}) {
  return (
    <div className={`relative inline-flex shrink-0 ${className}`}>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full appearance-none rounded-xl border border-line bg-panel-2 py-1.5 pr-8 pl-3 text-[13px] text-fg outline-none transition-colors hover:border-line-strong hover:bg-panel-hover focus:border-accent"
      >
        {children}
      </select>
      <ChevronDown
        size={13}
        strokeWidth={2.2}
        className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-faint"
      />
    </div>
  )
}
