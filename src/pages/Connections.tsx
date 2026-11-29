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

import { ArrowDown, ArrowUp, Network, Search, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { PageHeader } from '../components/Sidebar'
import { VirtualList } from '../components/VirtualList'
import { Badge, Button, Card, Empty, StatCard } from '../components/ui'
import { formatBytes } from '../format'
import { useApp } from '../store/app'
import { CORE_LABEL } from '../types'

type ConnectionSort = 'default' | 'download' | 'upload'

function processName(metadata: {
  process: string
  process_path: string
}): string {
  const raw = metadata.process || metadata.process_path || ''
  return raw.split(/[\\/]/).pop() ?? ''
}

export function Connections() {
  const snapshot = useApp((state) => state.connections)
  const activeKind = useApp((state) => state.status?.active_core ?? null)
  const closeConnection = useApp((state) => state.closeConnection)
  const [query, setQuery] = useState('')
  const [sortBy, setSortBy] = useState<ConnectionSort>('default')
  const [confirmCloseAll, setConfirmCloseAll] = useState(false)

  useEffect(() => {
    if (!confirmCloseAll) return undefined
    const timer = window.setTimeout(() => setConfirmCloseAll(false), 3000)
    return () => window.clearTimeout(timer)
  }, [confirmCloseAll])

  const visible = useMemo(() => {
    const list = snapshot?.connections ?? []
    const needle = query.trim().toLowerCase()
    const filtered =
      needle === ''
        ? [...list]
        : list.filter((connection) => {
            const target =
              (connection.metadata.host || connection.metadata.destination_ip) +
              (connection.metadata.destination_port
                ? `:${connection.metadata.destination_port}`
                : '')
            return (
              target.toLowerCase().includes(needle) ||
              processName(connection.metadata).toLowerCase().includes(needle) ||
              connection.rule.toLowerCase().includes(needle) ||
              connection.rule_payload.toLowerCase().includes(needle) ||
              connection.chains.some((chain) => chain.toLowerCase().includes(needle))
            )
          })
    if (sortBy === 'download') {
      filtered.sort((a, b) => b.download - a.download)
    } else if (sortBy === 'upload') {
      filtered.sort((a, b) => b.upload - a.upload)
    }
    return filtered
  }, [snapshot, query, sortBy])

  const handleCloseAll = () => {
    if (!confirmCloseAll) {
      setConfirmCloseAll(true)
      return
    }
    setConfirmCloseAll(false)
    void closeConnection(null)
  }

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-4">
      <PageHeader
        title="连接"
        description={
          snapshot
            ? query.trim()
              ? `匹配 ${visible.length} / ${snapshot.connections.length} 条活动连接`
              : `实时活跃连接与命中规则追踪（共 ${snapshot.connections.length} 条）`
            : '实时连接列表'
        }
        actions={
          <Button
            variant="danger"
            disabled={!snapshot || snapshot.connections.length === 0}
            onClick={handleCloseAll}
          >
            {confirmCloseAll ? '确认关闭全部？' : '关闭全部'}
          </Button>
        }
      />

      {snapshot && (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
          <StatCard
            icon={<Network size={15} />}
            tone="accent"
            label="当前活动连接"
            value={`${snapshot.connections.length} 条`}
          />
          <StatCard
            icon={<ArrowUp size={15} />}
            tone="success"
            label="累计上传流量"
            value={formatBytes(snapshot.upload_total)}
          />
          <StatCard
            icon={<ArrowDown size={15} />}
            tone="neutral"
            label="累计下载流量"
            value={formatBytes(snapshot.download_total)}
          />
        </div>
      )}

      {snapshot && snapshot.connections.length > 0 && (
        <Card className="p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search
                size={15}
                className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint"
              />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && query) setQuery('')
                }}
                placeholder="搜索目标域名、IP、进程、规则或链路"
                className="w-full rounded-xl border border-line bg-panel-2 py-2 pr-8 pl-9 text-[13px] text-fg outline-none placeholder:text-faint focus:border-accent"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="清空搜索"
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-faint hover:text-fg"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="flex items-center gap-1 rounded-xl border border-line bg-panel-2 p-1 text-[12px]">
              {(
                [
                  ['default', '默认'],
                  ['download', '下载最多'],
                  ['upload', '上传最多'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSortBy(key)}
                  className={`rounded-lg px-2.5 py-1 transition-colors ${
                    sortBy === key ? 'bg-accent-soft text-accent' : 'text-muted hover:text-fg'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden p-0">
        {!snapshot ? (
          <Empty>
            {activeKind
              ? `${CORE_LABEL[activeKind]} 没有控制器 API，无法显示连接。该功能仅支持 Mihomo 与 sing-box。`
              : '核心未运行，或当前核心不支持控制器 API'}
          </Empty>
        ) : visible.length === 0 ? (
          <Empty>{snapshot.connections.length > 0 ? '没有匹配的连接' : '当前没有活动连接'}</Empty>
        ) : (
          <div>
            <div className="grid grid-cols-[1fr_96px_64px_minmax(100px,1fr)_76px_76px_40px] gap-3 border-b border-line px-5 py-2.5 text-[11px] font-semibold tracking-wide text-faint uppercase">
              <div>目标</div>
              <div>进程</div>
              <div>网络</div>
              <div>链路</div>
              <div className="text-right">上传</div>
              <div className="text-right">下载</div>
              <div />
            </div>
            <VirtualList
              items={visible}
              rowHeight={56}
              maxHeightClass="max-h-[calc(100vh-330px)]"
              renderRow={(connection) => (
                <div
                  key={connection.id}
                  className="grid h-[56px] grid-cols-[1fr_96px_64px_minmax(100px,1fr)_76px_76px_40px] items-center gap-3 border-b border-line px-5 text-[13px] transition-colors last:border-b-0 hover:bg-panel-hover"
                >
                  <div className="min-w-0 select-text">
                    <div className="truncate text-fg">
                      {connection.metadata.host || connection.metadata.destination_ip}
                      {connection.metadata.destination_port && (
                        <span className="text-faint">
                          :{connection.metadata.destination_port}
                        </span>
                      )}
                    </div>
                    {connection.rule && (
                      <div className="truncate text-[11px] text-faint">
                        {connection.rule}
                        {connection.rule_payload ? ` · ${connection.rule_payload}` : ''}
                      </div>
                    )}
                  </div>
                  <div className="truncate text-muted">
                    {processName(connection.metadata) || '—'}
                  </div>
                  <div>
                    <Badge>{connection.metadata.network || '—'}</Badge>
                  </div>
                  <div className="truncate text-muted">
                    {connection.chains.length > 0 ? connection.chains.join(' ← ') : '—'}
                  </div>
                  <div className="text-right text-muted tabular">
                    {formatBytes(connection.upload)}
                  </div>
                  <div className="text-right text-muted tabular">
                    {formatBytes(connection.download)}
                  </div>
                  <div className="text-right">
                    <button
                      onClick={() => closeConnection(connection.id)}
                      className="text-faint transition-colors hover:text-danger"
                      title="关闭此连接"
                    >
                      <X size={14} />
                    </button>
                  </div>
                </div>
              )}
            />
          </div>
        )}
      </Card>

      <p className="text-[12px] text-faint">
        数据来自核心的控制器 API，每 2 秒随状态刷新。Xray 没有这套 API，因此在 Xray 下此页为空。
      </p>
    </div>
  )
}
