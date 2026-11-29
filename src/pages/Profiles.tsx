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

import { Check, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { PageHeader } from '../components/Sidebar'
import { Badge, Button, Card, Empty } from '../components/ui'
import { formatRelativeTime } from '../format'
import { useApp } from '../store/app'

export function Profiles() {
  const library = useApp((state) => state.library)
  const busy = useApp((state) => state.busy)
  const busyAction = useApp((state) => state.busyAction)
  const importProfile = useApp((state) => state.importProfile)
  const useProfile = useApp((state) => state.useProfile)
  const removeProfile = useApp((state) => state.removeProfile)
  const refreshProfile = useApp((state) => state.refreshProfile)

  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const nameInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (adding) {
      nameInputRef.current?.focus()
    }
  }, [adding])

  useEffect(() => {
    if (!confirmDeleteId) return undefined
    const timer = window.setTimeout(() => setConfirmDeleteId(null), 3000)
    return () => window.clearTimeout(timer)
  }, [confirmDeleteId])

  const submit = async () => {
    const trimmed = text.trim()
    if (!trimmed) return
    const stored = await importProfile(trimmed, name.trim() || '未命名配置')
    if (stored) {
      setText('')
      setName('')
      setAdding(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-4">
      <PageHeader
        title="配置"
        description="导入订阅 URL、Clash YAML 或分享链接列表，切换时自动应用并重编核心配置"
        actions={
          <Button variant="primary" onClick={() => setAdding((value) => !value)}>
            <Plus size={15} strokeWidth={2.2} />
            导入配置
          </Button>
        }
      />

      {adding && (
        <Card className="animate-card-expand">
          <div
            className="space-y-3"
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setAdding(false)
              }
            }}
          >
            <div>
              <label className="mb-1.5 block text-[12px] text-muted">名称</label>
              <input
                ref={nameInputRef}
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如 jp-sub（URL 订阅留空则自动用域名）"
                className="w-full rounded-xl border border-line bg-panel-2 px-3 py-2 text-[13px] text-fg outline-none placeholder:text-faint focus:border-accent"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] text-muted">
                订阅地址或内容（订阅 URL、分享链接列表、base64 订阅或 Clash YAML）
              </label>
              <textarea
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                    event.preventDefault()
                    if (!busy && text.trim().length > 0) void submit()
                  }
                }}
                rows={6}
                spellCheck={false}
                placeholder={'https://example.com/sub\n或 vless://...\ntrojan://...\nss://...'}
                className="w-full resize-y rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 font-mono text-[12px] leading-relaxed text-fg outline-none placeholder:text-faint focus:border-accent"
              />
              <p className="mt-1.5 text-[12px] text-faint">
                支持订阅 URL、Shadowsocks / VMess / VLESS / Trojan / Hysteria2 / TUIC / SOCKS5 /
                HTTP。导入 Clash 订阅时自动继承规则；按 Ctrl/⌘+Enter 快速保存。
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                disabled={busy || text.trim().length === 0}
                onClick={submit}
              >
                {busyAction === 'import' ? '导入中…' : '保存'}
              </Button>
              <Button onClick={() => setAdding(false)}>取消</Button>
            </div>
          </div>
        </Card>
      )}

      {library.profiles.length === 0 ? (
        <Card>
          <Empty>
            还没有配置。
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="ml-1 text-accent hover:underline"
            >
              点此导入订阅或分享链接
            </button>
          </Empty>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {library.profiles.map((profile) => {
            const active = profile.id === library.active
            const refreshing = busyAction === `refresh:${profile.id}`
            return (
              <Card key={profile.id} active={active} className="flex flex-col justify-between">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[15px] font-semibold text-fg">
                      {profile.name}
                    </span>
                    {active && <Badge tone="accent">活动中</Badge>}
                    {profile.subscription && <Badge>订阅</Badge>}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2 text-[12px] text-muted tabular">
                    <span className="rounded-lg bg-panel-2 px-2 py-0.5">
                      {profile.node_count} 个节点
                    </span>
                    <span className="rounded-lg bg-panel-2 px-2 py-0.5">
                      {(profile.rule_count ?? 0) > 0
                        ? `${profile.rule_count} 条订阅规则`
                        : '内置分流规则'}
                    </span>
                    <span className="rounded-lg bg-panel-2 px-2 py-0.5">
                      {profile.format === 'base64_subscription'
                        ? 'base64'
                        : profile.format === 'clash_yaml'
                          ? 'Clash YAML'
                          : 'URI 列表'}
                    </span>
                  </div>
                  {profile.subscription && (
                    <div className="mt-2 text-[11.5px] text-faint">
                      更新于 {formatRelativeTime(profile.subscription.last_fetch_ms)}
                    </div>
                  )}
                  <div className="mt-1 truncate text-[12px] text-faint">
                    {profile.source === 'pasted' ? '本地导入' : profile.source || '—'}
                  </div>
                  {profile.subscription?.last_error && (
                    <div
                      className="mt-1.5 truncate text-[11.5px] text-danger"
                      title={profile.subscription.last_error}
                    >
                      上次刷新失败：{profile.subscription.last_error}
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3.5">
                  {active ? (
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-accent">
                      <Check size={14} strokeWidth={2.4} />
                      当前使用中
                    </span>
                  ) : (
                    <Button onClick={() => useProfile(profile.id)}>设为活动</Button>
                  )}
                  {profile.subscription && (
                    <Button
                      className="px-2.5"
                      disabled={busy}
                      onClick={() => refreshProfile(profile.id)}
                      title="立即刷新订阅"
                    >
                      <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
                    </Button>
                  )}
                  {confirmDeleteId === profile.id ? (
                    <div className="ml-auto flex items-center gap-1.5">
                      <Button
                        variant="danger"
                        className="px-2.5 text-[12px]"
                        onClick={() => {
                          setConfirmDeleteId(null)
                          void removeProfile(profile.id)
                        }}
                      >
                        确认删除
                      </Button>
                      <Button
                        className="px-2.5 text-[12px]"
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        取消
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="danger"
                      className="ml-auto px-2.5"
                      onClick={() => setConfirmDeleteId(profile.id)}
                      title="删除配置"
                    >
                      <Trash2 size={14} />
                    </Button>
                  )}
                </div>
              </Card>
            )
          })}
        </div>
      )}
    </div>
  )
}
