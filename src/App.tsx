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

import { listen } from '@tauri-apps/api/event'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Sidebar } from './components/Sidebar'
import { Connections } from './pages/Connections'
import { Dashboard } from './pages/Dashboard'
import { Logs } from './pages/Logs'
import { Profiles } from './pages/Profiles'
import { Proxies } from './pages/Proxies'
import { Rules } from './pages/Rules'
import { Settings } from './pages/Settings'
import { isTauri } from './services/api'
import { useApp, type Page } from './store/app'
import type { LatencySample, TrafficSample } from './types'

const SHORTCUT_PAGES: Page[] = [
  'dashboard',
  'proxies',
  'rules',
  'connections',
  'profiles',
  'logs',
  'settings',
]

export function App() {
  const page = useApp((state) => state.page)
  const setPage = useApp((state) => state.setPage)
  const settings = useApp((state) => state.settings)
  const error = useApp((state) => state.error)
  const clearError = useApp((state) => state.clearError)
  const notice = useApp((state) => state.notice)
  const clearNotice = useApp((state) => state.clearNotice)
  const [noticePaused, setNoticePaused] = useState(false)
  const refresh = useApp((state) => state.refresh)
  const refreshLive = useApp((state) => state.refreshLive)
  const refreshLibrary = useApp((state) => state.refreshLibrary)
  const loadSettings = useApp((state) => state.loadSettings)
  const pushTraffic = useApp((state) => state.pushTraffic)
  const mergeLatencySamples = useApp((state) => state.mergeLatencySamples)

  // Theme: an explicit class on <html> so both Tailwind and the CSS variables
  // switch together, with "system" tracked live rather than resolved once.
  useEffect(() => {
    const theme = settings?.theme ?? 'dark'
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    if (theme === 'system') {
      media.addEventListener('change', apply)
      return () => media.removeEventListener('change', apply)
    }
    return undefined
  }, [settings?.theme])

  useEffect(() => {
    void loadSettings()
    void refresh()
    let timer: number | undefined
    const stopTimer = () => {
      if (timer !== undefined) {
        window.clearInterval(timer)
        timer = undefined
      }
    }
    const startTimer = () => {
      stopTimer()
      if (document.hidden) return
      timer = window.setInterval(() => void refreshLive(), 2000)
    }
    const onVisibility = () => {
      if (document.hidden) {
        stopTimer()
      } else {
        void refreshLive()
        startTimer()
      }
    }
    startTimer()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopTimer()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [loadSettings, refresh, refreshLive])

  // Tray actions, traffic stream, and background jobs report via Tauri events.
  useEffect(() => {
    if (!isTauri) return undefined
    const pendingNotice = listen<string>('triproxy-notice', (event) => {
      useApp.setState({ notice: event.payload })
    })
    const pendingProfiles = listen('triproxy-profiles-changed', () => {
      void refreshLibrary()
    })
    const pendingStatus = listen('triproxy-status-changed', () => {
      void refreshLive()
    })
    const pendingTraffic = listen<TrafficSample>('triproxy-traffic', (event) => {
      pushTraffic(event.payload)
    })

    let sampleQueue: LatencySample[] = []
    let flushTimer: number | undefined
    const flushSamples = () => {
      flushTimer = undefined
      if (sampleQueue.length === 0) return
      const batch = sampleQueue
      sampleQueue = []
      mergeLatencySamples(batch)
    }
    const pendingLatency = listen<LatencySample>('triproxy-latency-sample', (event) => {
      sampleQueue.push(event.payload)
      if (flushTimer === undefined) {
        flushTimer = window.setTimeout(flushSamples, 80)
      }
    })

    return () => {
      if (flushTimer !== undefined) {
        window.clearTimeout(flushTimer)
      }
      void pendingNotice.then((off) => off())
      void pendingProfiles.then((off) => off())
      void pendingStatus.then((off) => off())
      void pendingTraffic.then((off) => off())
      void pendingLatency.then((off) => off())
    }
  }, [refreshLibrary, refreshLive, pushTraffic, mergeLatencySamples])

  useEffect(() => {
    if (!notice || noticePaused) return undefined
    const timer = window.setTimeout(() => clearNotice(), 3500)
    return () => window.clearTimeout(timer)
  }, [notice, noticePaused, clearNotice])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
        const index = Number(event.key) - 1
        if (Number.isInteger(index) && index >= 0 && index < SHORTCUT_PAGES.length) {
          event.preventDefault()
          setPage(SHORTCUT_PAGES[index])
          return
        }
      }
      if (event.key === 'Escape') {
        const active = document.activeElement
        if (active && active.matches('input, textarea, select')) return
        if (notice) clearNotice()
        if (error) clearError()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setPage, notice, error, clearNotice, clearError])

  /**
   * Suppress the WebView's page context menu.
   *
   * Right-clicking anywhere used to offer 返回 / 刷新 / 另存为 / 打印 / 更多工具 —
   * a browser's menu inside a desktop window. "Back" is the worst of them: the
   * pages navigate through `history.replaceState`, so it can jump to a state the
   * UI no longer matches.
   *
   * Editable fields keep the native menu on purpose: there it is the *editing*
   * menu (undo, cut, copy, paste), and pasting a subscription URL by right-click
   * is how a lot of people work.
   *
   * Development builds keep everything, because "Inspect element" lives in that
   * same menu and is the only way to open the inspector from a release-style
   * window.
   */
  useEffect(() => {
    if (import.meta.env.DEV) return undefined
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest('input, textarea, [contenteditable="true"]')) return
      event.preventDefault()
    }
    window.addEventListener('contextmenu', onContextMenu)
    return () => window.removeEventListener('contextmenu', onContextMenu)
  }, [])

  return (
    <div className="flex h-full overflow-hidden bg-bg text-fg">
      <Sidebar />
      {/*
        The log page needs a fixed-height inner scroller, so it gets a flex
        container instead of the scrolling one the other pages use.
      */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {page === 'logs' ? (
          <div key={page} className="animate-page-enter min-h-0 flex-1 px-6 py-5 lg:px-8 lg:py-6">
            <Logs />
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto px-6 py-5 lg:px-8 lg:py-6">
            <div key={page} className="animate-page-enter">
              {page === 'dashboard' && <Dashboard />}
              {page === 'proxies' && <Proxies />}
              {page === 'rules' && <Rules />}
              {page === 'connections' && <Connections />}
              {page === 'profiles' && <Profiles />}
              {page === 'settings' && <Settings />}
            </div>
          </div>
        )}
      </main>

      {(notice || error) && (
        <div className="fixed right-5 bottom-5 z-50 flex flex-col items-end gap-2">
          {notice && (
            <div
              onMouseEnter={() => setNoticePaused(true)}
              onMouseLeave={() => setNoticePaused(false)}
              className="animate-toast-enter flex max-w-[420px] items-start gap-3 rounded-2xl border border-line bg-panel px-4 py-3 shadow-card-hover"
            >
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-accent" />
              <p className="text-[12.5px] leading-relaxed text-fg">{notice}</p>
              <button
                onClick={clearNotice}
                className="mt-0.5 shrink-0 text-faint hover:text-fg"
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>
          )}

          {error && (
            <div className="animate-toast-enter flex max-w-[420px] items-start gap-3 rounded-2xl border border-danger/40 bg-panel px-4 py-3 shadow-card-hover">
              <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-danger" />
              <p className="text-[12.5px] leading-relaxed text-fg">{error}</p>
              <button
                onClick={clearError}
                className="mt-0.5 shrink-0 text-faint hover:text-fg"
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
