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

import {
  Activity,
  ArrowDownUp,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Gauge,
  Globe,
  Layers,
  MemoryStick,
  Power,
  RotateCw,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { PageHeader } from '../components/Sidebar'
import {
  Badge,
  Button,
  Card,
  SectionTitle,
  SegmentedControl,
  StatCard,
  StateDot,
  Toggle,
} from '../components/ui'
import { formatBytes, formatMemory, formatRate, formatUptime } from '../format'
import { useApp } from '../store/app'
import { CORE_LABEL, STATE_LABEL, type RuleMode, type Selection } from '../types'

/**
 * How often the active node is re-measured.
 *
 * Each measurement is a real HTTP request through the proxy, so this cannot ride
 * on the two-second status poll: that would turn a status indicator into a
 * steady stream of requests and distort the traffic graph it sits next to.
 */
const DELAY_INTERVAL_MS = 15_000

const MODE_OPTIONS: { value: RuleMode; label: string }[] = [
  { value: 'split', label: '规则分流' },
  { value: 'global', label: '全局代理' },
  { value: 'direct', label: '全局直连' },
]

function describeSelection(selection: Selection): string {
  const winner = selection.evaluations.find((entry) => entry.core === selection.selected)
  const parts: string[] = []

  if (winner && winner.native_features.length > 0) {
    parts.push(
      `${CORE_LABEL[selection.selected]} 原生支持 ${winner.native_features.join(' + ')}`,
    )
  } else {
    parts.push(`${CORE_LABEL[selection.selected]} 是默认的通用核心，没有候选需要特殊能力`)
  }

  const eliminated = selection.evaluations.filter((entry) => !entry.eligible)
  if (eliminated.length > 0) {
    parts.push(
      `已排除 ${eliminated
        .map((entry) => `${CORE_LABEL[entry.core]}（缺少 ${entry.unmet.join('、')}）`)
        .join('、')}`,
    )
  }

  return parts.join('；')
}

export function Dashboard() {
  const status = useApp((state) => state.status)
  const library = useApp((state) => state.library)
  const nodes = useApp((state) => state.nodes)
  const selection = useApp((state) => state.selection)
  const settings = useApp((state) => state.settings)
  const tunStatus = useApp((state) => state.tunStatus)
  const proxy = useApp((state) => state.proxy)
  const traffic = useApp((state) => state.traffic)
  const cumulativeUp = useApp((state) => state.cumulativeUp)
  const cumulativeDown = useApp((state) => state.cumulativeDown)
  const trafficHistory = useApp((state) => state.trafficHistory)
  const outboundIp = useApp((state) => state.outboundIp)
  const checkingIp = useApp((state) => state.checkingIp)
  const checkOutboundIp = useApp((state) => state.checkOutboundIp)
  const delay = useApp((state) => state.delay)
  const measureDelay = useApp((state) => state.measureDelay)
  const busy = useApp((state) => state.busy)
  const busyAction = useApp((state) => state.busyAction)
  const needsCoreRestart = useApp((state) => state.needsCoreRestart)
  const applySettingsRestart = useApp((state) => state.applySettingsRestart)
  const setPage = useApp((state) => state.setPage)
  const setSystemProxy = useApp((state) => state.setSystemProxy)
  const setTun = useApp((state) => state.setTun)
  const setRuleMode = useApp((state) => state.setRuleMode)
  const start = useApp((state) => state.start)
  const switchTo = useApp((state) => state.switchTo)
  const installCore = useApp((state) => state.installCore)
  const updateCore = useApp((state) => state.updateCore)
  const stop = useApp((state) => state.stop)
  const [showWhy, setShowWhy] = useState(false)
  const [showCores, setShowCores] = useState<boolean | null>(null)

  const running = status?.cores.find((core) => core.state === 'running')
  const anyCoreInstalled = status?.cores.some((core) => core.binary) ?? true
  const coresExpanded = showCores ?? !anyCoreInstalled
  const connected = Boolean(running)
  const activeProfile = library.profiles.find((entry) => entry.id === library.active)
  const activeNodeName = activeProfile?.selected_node
    ? (nodes.find((node) => node.id === activeProfile.selected_node)?.name ?? '未知节点')
    : '自动选择'

  const copyEndpoint = async (endpoint: string) => {
    try {
      await navigator.clipboard.writeText(endpoint)
      useApp.setState({ notice: `已复制代理地址 ${endpoint}` })
    } catch {
      useApp.setState({ error: '无法访问剪贴板' })
    }
  }

  const runningKind = running?.kind ?? null
  useEffect(() => {
    if (!runningKind) return undefined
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
      void measureDelay()
      timer = window.setInterval(() => void measureDelay(), DELAY_INTERVAL_MS)
    }
    const onVisibility = () => {
      if (document.hidden) {
        stopTimer()
      } else {
        startTimer()
      }
    }
    startTimer()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      stopTimer()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [runningKind, measureDelay])

  const appMainMem = status?.app_memory_bytes
  const webviewMem = status?.webview_memory_bytes
  const totalAppMem = status?.process_memory_bytes

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-4">
      <PageHeader
        title="仪表盘"
        description="连接状态、流量趋势、网络接管与多核心调度一览"
        actions={
          !connected && !activeProfile ? (
            <Button variant="primary" onClick={() => setPage('profiles')}>
              导入配置
            </Button>
          ) : (
            <Button
              variant={connected ? 'ghost' : 'primary'}
              disabled={busy}
              onClick={() => (connected ? stop() : start(null))}
              className="px-4"
            >
              <Power size={15} strokeWidth={2.2} />
              {busyAction === 'connect'
                ? '连接中…'
                : busyAction === 'disconnect'
                  ? '断开中…'
                  : connected
                    ? '断开连接'
                    : '立即连接'}
            </Button>
          )
        }
      />

      {/* Hero Connection Banner */}
      <Card
        active={connected}
        className={
          connected
            ? 'bg-gradient-to-br from-accent-soft/75 via-panel to-panel'
            : 'bg-panel'
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <StateDot state={running?.state ?? 'stopped'} />
              <Badge tone={connected ? 'success' : 'neutral'}>
                {connected ? STATE_LABEL[running!.state] : '未连接'}
              </Badge>
              {running && (
                <Badge tone="accent">
                  {CORE_LABEL[running.kind]}
                  {running.binary_version ? ` v${running.binary_version}` : ''}
                </Badge>
              )}
              {settings?.tun && (
                <Badge tone="accent">
                  TUN · {tunStatus?.interface_name ?? 'triproxy'}
                </Badge>
              )}
              {proxy && <Badge tone="neutral">系统代理</Badge>}
            </div>

            <div className="mt-3 truncate text-[24px] leading-tight font-semibold tracking-tight text-fg">
              {activeProfile?.name ?? '未选择活动配置'}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-muted tabular">
              {connected ? (
                <>
                  <button
                    type="button"
                    onClick={() => setPage('proxies')}
                    title="点击切换节点"
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel-2/80 px-2.5 py-1 text-fg transition-colors hover:border-accent/40 hover:text-accent"
                  >
                    <Activity size={12} className="text-accent" />
                    <span className="max-w-[220px] truncate">{activeNodeName}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void copyEndpoint(`127.0.0.1:${running!.listen_port ?? 7890}`)
                    }
                    title="点击复制代理地址"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-panel-2/80 px-2.5 py-1 transition-colors hover:border-line-strong hover:text-fg"
                  >
                    <span>127.0.0.1:{running!.listen_port ?? 7890}</span>
                    <Copy size={11} className="text-faint" />
                  </button>
                  <span className="text-faint">
                    已运行 {formatUptime(running!.uptime_secs)}
                  </span>
                </>
              ) : (
                <span>
                  {activeProfile
                    ? `就绪 · 节点「${activeNodeName}」，点击右上角「立即连接」即可开始`
                    : '请先前往「配置」页导入订阅或分享链接'}
                </span>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {activeProfile && (
              <Button onClick={() => setPage('proxies')}>节点列表</Button>
            )}
            <Button
              variant={connected ? 'danger' : 'primary'}
              disabled={busy || (!connected && !activeProfile)}
              onClick={() => (connected ? stop() : start(null))}
            >
              <Power size={14} strokeWidth={2.2} />
              {connected ? '断开' : '连接'}
            </Button>
          </div>
        </div>
      </Card>

      {connected && needsCoreRestart && (
        <div className="animate-card-expand flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3 text-[13px]">
          <span className="text-fg">配置或网络设置已更改，重启核心后生效</span>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void applySettingsRestart()}
            className="px-3 py-1.5 text-[12.5px]"
          >
            <RotateCw
              size={13}
              className={busyAction?.startsWith('switch:') ? 'animate-spin' : ''}
            />
            {busyAction?.startsWith('switch:') ? '重启中…' : '立即重启生效'}
          </Button>
        </div>
      )}

      {/* 4-column Bento Stats */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          icon={<Gauge size={15} />}
          tone={
            delay?.latency_ms != null
              ? delay.latency_ms < 200
                ? 'success'
                : delay.latency_ms < 500
                  ? 'warn'
                  : 'danger'
              : 'neutral'
          }
          label="当前真实延迟"
          value={
            connected
              ? delay?.latency_ms != null
                ? `${delay.latency_ms} ms`
                : '—'
              : '未连接'
          }
          sublabel={
            connected
              ? delay?.error ?? (delay?.node ? `节点 ${delay.node}` : '点击右侧按钮重测')
              : '启动核心后自动探测'
          }
          action={
            connected ? (
              <button
                type="button"
                onClick={() => void measureDelay()}
                title="重新测量当前节点真实延迟"
                className="rounded-lg border border-line bg-panel-2 p-1.5 text-muted transition-colors hover:border-line-strong hover:text-fg"
              >
                <RotateCw size={12} />
              </button>
            ) : null
          }
        />

        <StatCard
          icon={<ArrowDownUp size={15} />}
          tone={connected ? 'accent' : 'neutral'}
          label="实时速率"
          value={
            traffic ? (
              <span className="text-[16px]">
                ↑ {formatRate(traffic.up)} · ↓ {formatRate(traffic.down)}
              </span>
            ) : (
              '—'
            )
          }
          sublabel={
            connected
              ? `累计 ↑ ${formatBytes(cumulativeUp)} · ↓ ${formatBytes(cumulativeDown)}`
              : '核心未运行'
          }
        />

        <StatCard
          icon={<Cpu size={15} />}
          tone={connected ? 'success' : 'neutral'}
          label="核心进程内存"
          value={connected ? formatMemory(running?.memory_bytes) : '—'}
          sublabel={
            connected
              ? `${CORE_LABEL[running!.kind]} · 运行 ${formatUptime(running!.uptime_secs)}`
              : '核心未运行'
          }
        />

        <StatCard
          icon={<MemoryStick size={15} />}
          tone="neutral"
          label="应用内存（含 WebView）"
          value={formatMemory(totalAppMem)}
          sublabel={`主进程 ${formatMemory(appMainMem)} · WebView ${formatMemory(webviewMem)}`}
        />
      </div>

      {/* 2-column Network Controls + Traffic & Outbound IP */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="flex flex-col justify-between">
          <div>
            <SectionTitle
              title="网络接管与模式"
              hint="系统代理与 TUN 可独立开启，互不冲突"
            />
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel-2/70 px-3.5 py-3">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-fg">代理模式</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">
                    规则 / 全局 / 直连即时生效
                  </div>
                </div>
                <SegmentedControl
                  size="sm"
                  value={settings?.rule_mode ?? 'split'}
                  options={MODE_OPTIONS}
                  disabled={!settings || busy}
                  onChange={(mode) => void setRuleMode(mode)}
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/70 px-3.5 py-3">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-fg">系统代理</div>
                  <div className="mt-0.5 truncate text-[11.5px] text-faint tabular">
                    {proxy
                      ? `已指向 ${proxy.endpoint}（${proxy.backend}）`
                      : connected
                        ? '接管系统 HTTP/HTTPS 代理，连接时可自动开启'
                        : '请先连接核心后开启'}
                  </div>
                </div>
                <Toggle
                  checked={proxy !== null}
                  disabled={!connected || busy}
                  onChange={(enabled) => void setSystemProxy(enabled)}
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/70 px-3.5 py-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[13.5px] font-medium text-fg">TUN 虚拟网卡</span>
                    <Badge tone={tunStatus?.elevated ? 'success' : 'neutral'}>
                      {busyAction === 'tun'
                        ? '授权中…'
                        : tunStatus?.elevated
                          ? 'Root 就绪'
                          : tunStatus?.authorized
                            ? '已授权'
                            : '需提权'}
                    </Badge>
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-faint">
                    网卡名 {tunStatus?.interface_name ?? 'triproxy'} · 退出软件时自动销毁并复位
                  </div>
                </div>
                <Toggle
                  checked={settings?.tun ?? false}
                  disabled={!settings || busy}
                  onChange={(enabled) => void setTun(enabled)}
                />
              </div>
            </div>
          </div>
        </Card>

        <div className="flex flex-col gap-4">
          {/* Traffic Graph Card */}
          <Card>
            <SectionTitle
              title="流量走势"
              action={
                traffic ? (
                  <span className="text-[11.5px] text-faint tabular">
                    最近 3 分钟 · 累计 ↑ {formatBytes(cumulativeUp)} · ↓{' '}
                    {formatBytes(cumulativeDown)}
                  </span>
                ) : null
              }
            />
            {traffic ? (
              <Sparkline history={trafficHistory} />
            ) : (
              <div className="flex h-16 items-center justify-center rounded-xl border border-dashed border-line bg-panel-2/50 text-[12.5px] text-faint">
                启动核心后实时绘制上下行流量波形
              </div>
            )}
          </Card>

          {/* Outbound IP & Active Profile Summary */}
          <Card className="flex-1">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
                  <Globe size={16} strokeWidth={2.1} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-medium text-fg">
                    <span>出口 IP 检测</span>
                    {outboundIp && (
                      <Badge tone={outboundIp.via_proxy ? 'accent' : 'neutral'}>
                        {outboundIp.via_proxy ? '经代理探测' : '直连探测'}
                      </Badge>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-[12.5px] text-muted tabular">
                    {outboundIp
                      ? outboundIp.error
                        ? outboundIp.error
                        : [
                            outboundIp.ip,
                            [outboundIp.country, outboundIp.city].filter(Boolean).join(' · '),
                            outboundIp.isp,
                          ]
                            .filter(Boolean)
                            .join(' — ')
                      : '检测当前生效的出口 IP、归属地与运营商'}
                  </p>
                </div>
              </div>
              <Button disabled={checkingIp} onClick={() => void checkOutboundIp()}>
                <RotateCw size={13} className={checkingIp ? 'animate-spin' : ''} />
                {checkingIp ? '检测中…' : '检测 IP'}
              </Button>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5 border-t border-line pt-3.5 text-[12px]">
              <div className="min-w-0 rounded-xl bg-panel-2/80 px-3 py-2">
                <div className="text-[11px] text-faint">当前配置</div>
                <div className="mt-0.5 truncate font-medium text-fg">
                  {activeProfile?.name ?? '未启用'}
                </div>
              </div>
              <div className="min-w-0 rounded-xl bg-panel-2/80 px-3 py-2">
                <div className="text-[11px] text-faint">可用节点</div>
                <div className="mt-0.5 truncate font-medium text-fg tabular">
                  {activeProfile ? `${activeProfile.node_count} 个` : '—'}
                </div>
              </div>
              <div className="min-w-0 rounded-xl bg-panel-2/80 px-3 py-2">
                <div className="text-[11px] text-faint">分流策略</div>
                <div className="mt-0.5 truncate font-medium text-fg tabular">
                  {activeProfile
                    ? (activeProfile.rule_count ?? 0) > 0
                      ? `订阅 ${activeProfile.rule_count} 条`
                      : '内置规则'
                    : '—'}
                </div>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Smart Engine Card */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-accent/20 bg-accent-soft text-accent">
              <Zap size={16} strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[14px] font-medium text-fg">Smart Engine 智能选核</span>
                {selection && <Badge tone="accent">{CORE_LABEL[selection.selected]}</Badge>}
                {selection?.overridden && <Badge tone="warn">手动指定</Badge>}
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                {selection ? describeSelection(selection) : '没有可用的配置，无法评估核心'}
              </p>
            </div>
          </div>

          {selection && (
            <button
              type="button"
              onClick={() => setShowWhy((value) => !value)}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-panel-2 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors hover:border-accent/40 hover:bg-accent-soft"
            >
              {showWhy ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {showWhy ? '收起评估详情' : '查看评估详情'}
            </button>
          )}
        </div>

        {showWhy && selection && (
          <div className="animate-card-expand mt-4 grid grid-cols-1 gap-2.5 border-t border-line pt-4 md:grid-cols-3">
            {selection.evaluations.map((evaluation) => {
              const selected = selection.selected === evaluation.core
              const detail = evaluation.eligible
                ? evaluation.native_features.length > 0
                  ? `原生支持 ${evaluation.native_features.join(' + ')}`
                  : '通用兼容，无额外限制'
                : `缺少 ${evaluation.unmet.join('、')}`
              return (
                <div
                  key={evaluation.core}
                  className={`rounded-xl border p-3 ${
                    selected
                      ? 'border-accent/40 bg-accent-soft/50'
                      : 'border-line bg-panel-2/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-medium text-fg">
                      {CORE_LABEL[evaluation.core]}
                    </span>
                    <Badge
                      tone={selected ? 'accent' : evaluation.eligible ? 'neutral' : 'danger'}
                    >
                      {selected ? '已选中' : evaluation.eligible ? '可用' : '不可用'}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-[12px] text-muted">{detail}</p>
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* Core Management Card (collapsed by default once cores exist, keeping unified UX clean) */}
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[14.5px] font-semibold text-fg">
                底层代理核心管理（高级）
              </span>
              <Badge tone="neutral">默认由系统统一调度</Badge>
            </div>
            <p className="mt-0.5 text-[12px] text-faint">
              同一配置自动编译到全部核心；日常无需手动操作，展开后可切换或更新核心
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPage('profiles')}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel-2 px-2.5 py-1.5 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg"
            >
              <Layers size={13} />
              配置库
            </button>
            <button
              type="button"
              onClick={() => setShowCores(!coresExpanded)}
              className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel-2 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors hover:border-accent/40 hover:bg-accent-soft"
            >
              {coresExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              {coresExpanded ? '收起核心管理' : '管理 / 切换核心'}
            </button>
          </div>
        </div>

        {!coresExpanded && status && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            {status.cores.map((core) => {
              const isRunning = core.state === 'running'
              return (
                <div
                  key={core.kind}
                  className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px] tabular ${
                    isRunning
                      ? 'border-accent/40 bg-accent-soft/60 text-fg'
                      : 'border-line bg-panel-2/70 text-muted'
                  }`}
                >
                  <StateDot state={core.state} />
                  <span className="font-medium">{CORE_LABEL[core.kind]}</span>
                  <span className="text-faint">
                    {core.binary_version ? `v${core.binary_version}` : '未安装'}
                  </span>
                </div>
              )
            })}
          </div>
        )}

        {coresExpanded && (
          <div className="animate-card-expand mt-4 grid grid-cols-1 gap-3.5 border-t border-line pt-4 md:grid-cols-3">
          {status?.cores.map((core) => {
            const isRunning = core.state === 'running'
            return (
              <div
                key={core.kind}
                className={`flex flex-col justify-between rounded-2xl border p-4 transition-all duration-200 ${
                  isRunning
                    ? 'border-accent/50 bg-accent-soft/45 shadow-glow'
                    : 'border-line bg-panel-2/70 hover:border-line-strong hover:bg-panel-hover/60'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <StateDot state={core.state} />
                      <span className="text-[15px] font-semibold text-fg">
                        {CORE_LABEL[core.kind]}
                      </span>
                    </div>
                    <Badge tone={isRunning ? 'success' : 'neutral'}>
                      {STATE_LABEL[core.state]}
                    </Badge>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-[12px] tabular">
                    <div className="rounded-lg bg-panel/70 px-2.5 py-1.5">
                      <div className="text-[10.5px] text-faint">版本</div>
                      <div className="mt-0.5 truncate text-fg">
                        {core.binary_version ? `v${core.binary_version}` : '未安装'}
                      </div>
                    </div>
                    <div className="rounded-lg bg-panel/70 px-2.5 py-1.5">
                      <div className="text-[10.5px] text-faint">内存占用</div>
                      <div className="mt-0.5 truncate text-fg">
                        {formatMemory(core.memory_bytes)}
                      </div>
                    </div>
                  </div>

                  {isRunning && (
                    <div className="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted tabular">
                      <ShieldCheck size={12} className="text-success" />
                      <span>监听 127.0.0.1:{core.listen_port ?? '—'}</span>
                    </div>
                  )}
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line/70 pt-3">
                  {isRunning ? (
                    <Badge tone="accent">当前活动核心</Badge>
                  ) : !core.binary ? (
                    <Button
                      variant="primary"
                      disabled={busy}
                      onClick={() => void installCore(core.kind)}
                      className="w-full py-1.5 text-[12.5px]"
                    >
                      {busyAction === `install:${core.kind}` ? '下载中…' : '下载核心'}
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void switchTo(core.kind)}
                        className="flex-1 py-1.5 text-[12.5px]"
                      >
                        {busyAction === `switch:${core.kind}` ? '切换中…' : '切换使用'}
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void updateCore(core.kind)}
                        className="px-3 py-1.5 text-[12.5px]"
                      >
                        {busyAction === `update:${core.kind}` ? '更新中…' : '更新'}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
          </div>
        )}
      </Card>
    </div>
  )
}

function Sparkline({ history }: { history: { up: number; down: number }[] }) {
  if (history.length < 2) {
    return (
      <div className="flex h-16 items-center justify-center rounded-xl bg-panel-2/70 text-[12px] text-faint">
        正在采集流量样本…
      </div>
    )
  }

  let max = 1
  for (const sample of history) {
    if (sample.up > max) max = sample.up
    if (sample.down > max) max = sample.down
  }

  const last = history.length - 1
  const upPoints: string[] = []
  const downPoints: string[] = []
  for (let i = 0; i < history.length; i++) {
    const x = ((i / last) * 100).toFixed(2)
    const sample = history[i]
    upPoints.push(`${x},${(100 - (sample.up / max) * 90).toFixed(2)}`)
    downPoints.push(`${x},${(100 - (sample.down / max) * 90).toFixed(2)}`)
  }

  return (
    <div className="rounded-xl border border-line bg-panel-2/60 p-2.5">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-14 w-full">
        <polyline
          points={downPoints.join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          className="text-accent"
        />
        <polyline
          points={upPoints.join(' ')}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          vectorEffect="non-scaling-stroke"
          className="text-success"
        />
      </svg>
    </div>
  )
}
