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
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  GitBranch,
  HardDrive,
  MemoryStick,
  Monitor,
  Moon,
  Network,
  RotateCw,
  Shield,
  Sliders,
  Sun,
  Upload,
} from 'lucide-react'
import { useEffect, useState } from 'react'

import { PageHeader } from '../components/Sidebar'
import {
  Badge,
  Button,
  Card,
  SectionTitle,
  SegmentedControl,
  Select,
  SettingRow,
  Toggle,
} from '../components/ui'
import { formatMemory } from '../format'
import { api } from '../services/api'
import {
  checkForUpdate,
  installUpdate,
  type AppUpdateInfo,
} from '../services/updater'
import { useApp } from '../store/app'
import { CORE_LABEL, type CoreKind, type Settings as AppSettings } from '../types'

type SettingsTab = 'general' | 'network' | 'core' | 'rules' | 'system'

const SETTINGS_TABS: { value: SettingsTab; label: string; icon: React.ReactNode }[] = [
  { value: 'general', label: '常规与外观', icon: <Sliders size={13} /> },
  { value: 'network', label: '网络与代理', icon: <Network size={13} /> },
  { value: 'core', label: '路由与 DNS', icon: <Sliders size={13} /> },
  { value: 'rules', label: '分流规则', icon: <GitBranch size={13} /> },
  { value: 'system', label: '系统与维护', icon: <HardDrive size={13} /> },
]

const CORES: (CoreKind | null)[] = [null, 'mihomo', 'sing-box', 'xray']
const THEMES = [
  { value: 'light', label: '浅色', desc: '明亮通透', icon: Sun },
  { value: 'dark', label: '深色', desc: '沉稳护眼', icon: Moon },
  { value: 'system', label: '跟随系统', desc: '自动切换', icon: Monitor },
] as const

const PROBE_PRESETS = [
  { label: 'gstatic 204', url: 'http://www.gstatic.com/generate_204' },
  { label: 'Cloudflare', url: 'https://cp.cloudflare.com/generate_204' },
  { label: 'Apple Captive', url: 'http://captive.apple.com/hotspot-detect.html' },
] as const

const UNIFIED_RULE_PRESETS = [
  {
    id: 'ai',
    label: 'AI 服务走代理',
    desc: 'OpenAI / Claude / Gemini',
    rules: [
      'DOMAIN-SUFFIX,openai.com,PROXY',
      'DOMAIN-SUFFIX,chatgpt.com,PROXY',
      'DOMAIN-SUFFIX,oaistatic.com,PROXY',
      'DOMAIN-SUFFIX,oaiusercontent.com,PROXY',
      'DOMAIN-SUFFIX,anthropic.com,PROXY',
      'DOMAIN-SUFFIX,claude.ai,PROXY',
      'DOMAIN-SUFFIX,gemini.google.com,PROXY',
    ],
  },
  {
    id: 'dev',
    label: 'GitHub 与开发源走代理',
    desc: 'GitHub / crates.io / npm / PyPI',
    rules: [
      'DOMAIN-SUFFIX,github.com,PROXY',
      'DOMAIN-SUFFIX,githubusercontent.com,PROXY',
      'DOMAIN-SUFFIX,githubassets.com,PROXY',
      'DOMAIN-SUFFIX,ghcr.io,PROXY',
      'DOMAIN-SUFFIX,npmjs.org,PROXY',
      'DOMAIN-SUFFIX,crates.io,PROXY',
      'DOMAIN-SUFFIX,pypi.org,PROXY',
    ],
  },
  {
    id: 'google',
    label: 'Google 与 YouTube 走代理',
    desc: 'Search / YouTube / gstatic',
    rules: [
      'DOMAIN-SUFFIX,google.com,PROXY',
      'DOMAIN-SUFFIX,googlevideo.com,PROXY',
      'DOMAIN-SUFFIX,youtube.com,PROXY',
      'DOMAIN-SUFFIX,ytimg.com,PROXY',
      'DOMAIN-SUFFIX,gstatic.com,PROXY',
    ],
  },
  {
    id: 'telegram',
    label: 'Telegram 走代理',
    desc: '域名与常用 DC 网段',
    rules: [
      'DOMAIN-SUFFIX,t.me,PROXY',
      'DOMAIN-SUFFIX,telegram.org,PROXY',
      'DOMAIN-SUFFIX,telegra.ph,PROXY',
      'IP-CIDR,91.108.4.0/22,PROXY',
      'IP-CIDR,149.154.160.0/20,PROXY',
    ],
  },
  {
    id: 'ads',
    label: '常见广告域名拦截',
    desc: '统一 REJECT 规则',
    rules: [
      'DOMAIN-SUFFIX,doubleclick.net,REJECT',
      'DOMAIN-SUFFIX,googlesyndication.com,REJECT',
      'DOMAIN-SUFFIX,googleadservices.com,REJECT',
      'DOMAIN-SUFFIX,adservice.google.com,REJECT',
      'DOMAIN-SUFFIX,adnxs.com,REJECT',
      'DOMAIN-SUFFIX,taboola.com,REJECT',
      'DOMAIN-SUFFIX,outbrain.com,REJECT',
    ],
  },
  {
    id: 'apple-ms',
    label: 'Apple 与微软服务直连',
    desc: 'App Store / iCloud / Windows Update',
    rules: [
      'DOMAIN-SUFFIX,apple.com,DIRECT',
      'DOMAIN-SUFFIX,icloud.com,DIRECT',
      'DOMAIN-SUFFIX,icloud-content.com,DIRECT',
      'DOMAIN-SUFFIX,mzstatic.com,DIRECT',
      'DOMAIN-SUFFIX,microsoft.com,DIRECT',
      'DOMAIN-SUFFIX,msftconnecttest.com,DIRECT',
      'DOMAIN-SUFFIX,windowsupdate.com,DIRECT',
    ],
  },
] as const

export function Settings() {
  const [tab, setTab] = useState<SettingsTab>('general')
  const settings = useApp((state) => state.settings)
  const status = useApp((state) => state.status)
  const dataDir = status?.data_dir ?? null
  const connected = status?.active_core !== null
  const runningCore = status?.cores.find((core) => core.state === 'running') ?? null
  const needsCoreRestart = useApp((state) => state.needsCoreRestart)
  const applySettingsRestart = useApp((state) => state.applySettingsRestart)
  const busy = useApp((state) => state.busy)
  const busyAction = useApp((state) => state.busyAction)
  const proxy = useApp((state) => state.proxy)
  const tunStatus = useApp((state) => state.tunStatus)
  const setSystemProxy = useApp((state) => state.setSystemProxy)
  const setTun = useApp((state) => state.setTun)
  const authorizeTun = useApp((state) => state.authorizeTun)
  const setRuleMode = useApp((state) => state.setRuleMode)
  const autostart = useApp((state) => state.autostart)
  const setAutostart = useApp((state) => state.setAutostart)
  const update = useApp((state) => state.updateSettings)
  const loadSettings = useApp((state) => state.loadSettings)
  const refresh = useApp((state) => state.refresh)

  const [rulesText, setRulesText] = useState(settings?.custom_rules ?? '')
  const [rulesError, setRulesError] = useState<string | null>(null)
  const [ruleSetsText, setRuleSetsText] = useState(settings?.rule_sets ?? '')
  const [ruleSetsError, setRuleSetsError] = useState<string | null>(null)
  const [listenPortDraft, setListenPortDraft] = useState(
    String(settings?.listen_port ?? 7890),
  )
  const [apiPortDraft, setApiPortDraft] = useState(String(settings?.api_port ?? 9090))
  const [proxyBypassDraft, setProxyBypassDraft] = useState(settings?.proxy_bypass ?? '')
  const [probeUrlDraft, setProbeUrlDraft] = useState(settings?.probe_url ?? '')
  const [showAdvancedCore, setShowAdvancedCore] = useState<boolean | null>(null)
  const [showRemoteRuleSets, setShowRemoteRuleSets] = useState<boolean | null>(null)

  const hasCoreOverrides = Boolean(
    settings &&
      (settings.core_preference !== null || settings.rule_set || !settings.proxy_groups),
  )
  const advancedCoreOpen = showAdvancedCore ?? hasCoreOverrides
  const remoteRuleSetsOpen = showRemoteRuleSets ?? ruleSetsText.trim().length > 0

  function isPresetActive(rules: readonly string[]): boolean {
    const existing = new Set(
      rulesText
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean),
    )
    return rules.every((rule) => existing.has(rule))
  }

  async function toggleRulePreset(label: string, presetRules: readonly string[]) {
    if (!settings) return
    const active = isPresetActive(presetRules)
    const currentLines = rulesText.split(/\r?\n/)
    const presetSet = new Set(presetRules)

    let nextLines: string[]
    if (active) {
      nextLines = currentLines.filter((line) => !presetSet.has(line.trim()))
    } else {
      const existing = new Set(currentLines.map((line) => line.trim()).filter(Boolean))
      nextLines = currentLines.filter((line, idx) => idx < currentLines.length - 1 || line.trim() !== '')
      for (const rule of presetRules) {
        if (!existing.has(rule)) nextLines.push(rule)
      }
    }

    const nextText = nextLines.join('\n').trim()
    setRulesError(null)
    if (nextText !== '') {
      try {
        await api.validateRules(nextText)
      } catch (error) {
        setRulesError(String(error))
        return
      }
    }

    setRulesText(nextText)
    await update({ custom_rules: nextText === '' ? null : nextText })
    useApp.setState({
      notice: `${active ? '已移除' : '已启用'}「${label}」规则${connected ? '，重启核心后生效' : ''}`,
    })
  }

  async function resetCoreNormalization() {
    if (!settings) return
    await update({
      core_preference: null,
      rule_set: false,
      proxy_groups: true,
    })
    useApp.setState({ notice: '已恢复全自动统一配置调度' })
  }

  useEffect(() => {
    setRulesText(settings?.custom_rules ?? '')
    setRuleSetsText(settings?.rule_sets ?? '')
    if (settings) {
      setListenPortDraft(String(settings.listen_port))
      setApiPortDraft(String(settings.api_port))
      setProxyBypassDraft(settings.proxy_bypass ?? '')
      setProbeUrlDraft(settings.probe_url ?? '')
    }
  }, [
    settings?.custom_rules,
    settings?.rule_sets,
    settings?.listen_port,
    settings?.api_port,
    settings?.proxy_bypass,
    settings?.probe_url,
  ])

  async function commitProbeUrl(override?: string) {
    if (!settings) return
    const raw = override !== undefined ? override : probeUrlDraft
    if (override !== undefined) setProbeUrlDraft(override)
    const next = raw.trim() || null
    if (next !== settings.probe_url) {
      await update({ probe_url: next })
      useApp.setState({ notice: '测速地址已保存' })
    }
  }

  async function commitListenPort() {
    if (!settings) return
    const port = Number(listenPortDraft)
    if (Number.isInteger(port) && port >= 1 && port <= 65535) {
      if (port !== settings.listen_port) {
        await update({ listen_port: port })
        useApp.setState({
          notice: connected ? '监听端口已保存，重启核心后生效' : '监听端口已保存',
        })
      }
    } else {
      setListenPortDraft(String(settings.listen_port))
    }
  }

  async function commitApiPort() {
    if (!settings) return
    const port = Number(apiPortDraft)
    if (Number.isInteger(port) && port >= 1 && port <= 65535) {
      if (port !== settings.api_port) {
        await update({ api_port: port })
        useApp.setState({
          notice: connected ? '控制器端口已保存，重启核心后生效' : '控制器端口已保存',
        })
      }
    } else {
      setApiPortDraft(String(settings.api_port))
    }
  }

  async function commitProxyBypass() {
    if (!settings) return
    const next = proxyBypassDraft.trim() === '' ? null : proxyBypassDraft
    if (next !== settings.proxy_bypass) {
      await update({ proxy_bypass: next })
      useApp.setState({ notice: '代理绕过列表已保存' })
    }
  }

  async function commitRules() {
    setRulesError(null)
    const normalized = rulesText.trim() === '' ? null : rulesText
    if (normalized === (settings?.custom_rules ?? null)) return
    try {
      await api.validateRules(rulesText)
    } catch (error) {
      setRulesError(String(error))
      return
    }
    await update({ custom_rules: normalized })
    useApp.setState({
      notice: connected ? '自定义规则已保存，重启核心后生效' : '自定义规则已保存',
    })
  }

  async function commitRuleSets() {
    setRuleSetsError(null)
    const normalized = ruleSetsText.trim() === '' ? null : ruleSetsText
    if (normalized === (settings?.rule_sets ?? null)) return
    try {
      await api.validateRuleSets(ruleSetsText)
    } catch (error) {
      setRuleSetsError(String(error))
      return
    }
    await update({ rule_sets: normalized })
    useApp.setState({
      notice: connected ? '规则集订阅已保存，重启核心后生效' : '规则集订阅已保存',
    })
  }

  async function copyDataDir() {
    if (!dataDir) return
    try {
      await navigator.clipboard.writeText(dataDir)
      useApp.setState({ notice: '已复制数据目录路径' })
    } catch {
      useApp.setState({ error: '无法访问剪贴板' })
    }
  }

  async function exportBackup() {
    try {
      const path = await api.exportBackup()
      if (path) useApp.setState({ notice: `已导出到 ${path}` })
    } catch (error) {
      useApp.setState({ error: String(error) })
    }
  }

  async function importBackup() {
    try {
      const count = await api.importBackup()
      if (count === null) return
      await loadSettings()
      await refresh()
      useApp.setState({ notice: `已导入 ${count} 个配置` })
    } catch (error) {
      useApp.setState({ error: String(error) })
    }
  }

  if (!settings) {
    return (
      <div className="mx-auto w-full max-w-[1480px]">
        <PageHeader title="设置" />
        <Card>正在加载配置…</Card>
      </div>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[1480px] space-y-4">
      <PageHeader
        title="设置"
        description="按类别整理的模块化配置；所有开关自动保存，网络与规则改动可在重启核心后生效"
        actions={
          <SegmentedControl
            value={tab}
            options={SETTINGS_TABS}
            onChange={setTab}
          />
        }
      />

      {connected && needsCoreRestart && (
        <div className="animate-card-expand flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-accent/30 bg-accent-soft px-4 py-3 text-[13px]">
          <span className="text-fg">当前有未生效的核心配置更改，重启核心后立即生效</span>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void applySettingsRestart()}
            className="px-3.5 py-1.5 text-[12.5px]"
          >
            <RotateCw
              size={13}
              className={busyAction?.startsWith('switch:') ? 'animate-spin' : ''}
            />
            {busyAction?.startsWith('switch:') ? '重启中…' : '立即重启核心'}
          </Button>
        </div>
      )}

      {tab === 'general' && (
        <div key="general" className="animate-page-enter grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <SectionTitle
              title="界面主题"
              hint="切换应用的明暗配色，立即生效"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {THEMES.map((theme) => {
                const Icon = theme.icon
                const active = settings.theme === theme.value
                return (
                  <button
                    key={theme.value}
                    type="button"
                    onClick={() => update({ theme: theme.value })}
                    className={`flex flex-col items-start gap-2 rounded-2xl border p-4 text-left transition-all duration-150 ${
                      active
                        ? 'border-accent/50 bg-accent-soft shadow-glow'
                        : 'border-line bg-panel-2/70 hover:border-line-strong hover:bg-panel-hover'
                    }`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span
                        className={`flex h-8 w-8 items-center justify-center rounded-xl border ${
                          active
                            ? 'border-accent/30 bg-panel text-accent'
                            : 'border-line bg-panel text-muted'
                        }`}
                      >
                        <Icon size={16} />
                      </span>
                      {active && <Check size={15} className="text-accent" />}
                    </div>
                    <div className="mt-1">
                      <div className="text-[13.5px] font-medium text-fg">{theme.label}</div>
                      <div className="text-[11.5px] text-faint">{theme.desc}</div>
                    </div>
                  </button>
                )
              })}
            </div>
          </Card>

          <Card>
            <SectionTitle
              title="窗口与启动行为"
              hint="控制关闭窗口、开机自启与自动连接行为"
            />
            <SettingRow
              title="关闭窗口时驻留托盘"
              hint="开启后点击关闭按钮仅隐藏窗口，代理继续在后台运行；通过托盘菜单可完全退出"
            >
              <Toggle
                checked={settings.close_to_tray}
                onChange={(close_to_tray) => update({ close_to_tray })}
              />
            </SettingRow>
            <SettingRow
              title="开机自启"
              hint="登录桌面时自动启动 TriProxy；Windows 上可能需要管理员确认"
            >
              <Toggle
                checked={autostart ?? false}
                onChange={(enabled) => void setAutostart(enabled)}
              />
            </SettingRow>
            <SettingRow
              title="启动后自动连接"
              hint="存在活动配置时，打开应用即自动拉起代理核心"
            >
              <Toggle
                checked={settings.auto_connect}
                onChange={(auto_connect) => update({ auto_connect })}
              />
            </SettingRow>
          </Card>
        </div>
      )}

      {tab === 'network' && (
        <div key="network" className="animate-page-enter grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <SectionTitle
              title="系统代理与工作模式"
              hint="系统代理与 TUN 可独立控制，开启 TUN 时系统代理不会被强行关闭"
            />
            <SettingRow
              title="代理模式"
              hint="规则模式优先使用订阅自带规则，无订阅规则时自动使用内置规则"
            >
              <Select
                value={settings.rule_mode}
                onChange={(value) =>
                  void setRuleMode(value as AppSettings['rule_mode'])
                }
              >
                <option value="split">规则分流（split）</option>
                <option value="global">全局代理（global）</option>
                <option value="direct">全局直连（direct）</option>
              </Select>
            </SettingRow>
            <SettingRow
              title="系统代理"
              hint={
                proxy
                  ? `当前指向 ${proxy.endpoint}（${proxy.backend}）`
                  : '接管系统 HTTP/HTTPS 代理，关闭核心或退出软件时自动还原'
              }
            >
              <Toggle
                checked={proxy !== null}
                disabled={busy}
                onChange={(enabled) => void setSystemProxy(enabled)}
              />
            </SettingRow>
            <SettingRow
              title="代理绕过列表"
              hint="分号分隔；留空使用内置默认值（localhost 与常见内网网段），失焦或回车保存"
            >
              <input
                value={proxyBypassDraft}
                onChange={(event) => setProxyBypassDraft(event.target.value)}
                onBlur={() => void commitProxyBypass()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                placeholder="localhost;*.internal;192.168.*"
                className="w-[220px] rounded-xl border border-line bg-panel-2 px-3 py-1.5 text-[12.5px] text-fg outline-none placeholder:text-faint focus:border-accent sm:w-[250px]"
              />
            </SettingRow>
          </Card>

          <Card>
            <SectionTitle
              title="TUN 虚拟网卡"
              hint="接管全部系统流量；退出应用时会自动销毁网卡并复位开关"
              action={
                <Badge tone={tunStatus?.authorized ? 'success' : 'neutral'}>
                  {tunStatus?.elevated
                    ? 'Root 已就绪'
                    : tunStatus?.authorized
                      ? '内核已授权'
                      : '需要提权'}
                </Badge>
              }
            />
            <SettingRow
              title="TUN 模式"
              hint={`虚拟网卡名称 ${tunStatus?.interface_name ?? 'triproxy'}；开启后 Xray 会被自动排除`}
            >
              <div className="flex items-center gap-2">
                {!tunStatus?.authorized && (
                  <Button
                    disabled={busy}
                    onClick={() => void authorizeTun()}
                    className="px-2.5 py-1.5 text-[12px]"
                  >
                    <Shield size={13} />
                    {busyAction === 'authorize-tun' ? '授权中…' : '授权 TUN'}
                  </Button>
                )}
                <Toggle
                  checked={settings.tun}
                  disabled={busy}
                  onChange={(tun) => void setTun(tun)}
                />
              </div>
            </SettingRow>
            <SettingRow
              title="TUN 协议栈"
              hint="mixed 兼顾性能与兼容性；gVisor 纯用户态；system 原生内核栈"
            >
              <Select
                value={settings.tun_stack}
                onChange={(value) =>
                  update({ tun_stack: value as AppSettings['tun_stack'] })
                }
              >
                <option value="mixed">Mixed（推荐）</option>
                <option value="gvisor">gVisor</option>
                <option value="system">System</option>
              </Select>
            </SettingRow>
            <SettingRow
              title="严格路由 (strict-route)"
              hint="防止流量绕过 TUN；若与部分 VPN 或容器网桥冲突可关闭"
            >
              <Toggle
                checked={settings.strict_route}
                onChange={(strict_route) => update({ strict_route })}
              />
            </SettingRow>
            <SettingRow
              title="IPv6 支持"
              hint="开启后 DNS 与 TUN 网卡将同时转发 IPv6 流量（默认关闭防泄漏）"
            >
              <Toggle
                checked={settings.ipv6}
                onChange={(ipv6) => update({ ipv6 })}
              />
            </SettingRow>
          </Card>

          <Card className="xl:col-span-2">
            <SectionTitle
              title="端口与局域网共享"
              hint="本地混合代理与控制器 API 端口；修改端口后需重启核心生效"
            />
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/70 p-4">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-fg">允许局域网连接</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">
                    监听 0.0.0.0 而非仅本机 127.0.0.1
                  </div>
                </div>
                <Toggle
                  checked={settings.allow_lan}
                  onChange={(allow_lan) => update({ allow_lan })}
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/70 p-4">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-fg">本地监听端口</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">HTTP / SOCKS5 混合端口</div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={listenPortDraft}
                  onChange={(event) => setListenPortDraft(event.target.value)}
                  onBlur={() => void commitListenPort()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                  className="w-[96px] shrink-0 rounded-xl border border-line bg-panel px-3 py-1.5 text-right text-[13px] text-fg tabular outline-none focus:border-accent"
                />
              </div>

              <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel-2/70 p-4">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-fg">控制器端口</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">Mihomo / sing-box API</div>
                </div>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  value={apiPortDraft}
                  onChange={(event) => setApiPortDraft(event.target.value)}
                  onBlur={() => void commitApiPort()}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') event.currentTarget.blur()
                  }}
                  className="w-[96px] shrink-0 rounded-xl border border-line bg-panel px-3 py-1.5 text-right text-[13px] text-fg tabular outline-none focus:border-accent"
                />
              </div>
            </div>
          </Card>
        </div>
      )}

      {tab === 'core' && (
        <div key="core" className="animate-page-enter grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <SectionTitle
              title="统一配置编译与日志"
              hint="仅需维护一份 TriProxy 配置与规则，系统会自动编译并调度至最优内核"
              action={
                <Badge tone={hasCoreOverrides ? 'warn' : 'accent'}>
                  {hasCoreOverrides ? '已手动覆盖' : '全自动归一化'}
                </Badge>
              }
            />
            <div className="rounded-xl border border-line bg-panel-2/70 p-3.5 text-[12.5px] leading-relaxed text-muted">
              当前所有节点、分流规则、DNS 策略与 TUN 参数均采用统一格式存储，切换 Mihomo /
              sing-box / Xray 时自动完成格式编译与映射，无需分别编写三套配置文件。
            </div>
            <SettingRow title="日志级别" hint="调试连接与 DNS 问题时可切换为 debug">
              <Select
                value={settings.log_level}
                onChange={(value) => update({ log_level: value })}
              >
                {['debug', 'info', 'warn', 'error'].map((level) => (
                  <option key={level} value={level}>
                    {level}
                  </option>
                ))}
              </Select>
            </SettingRow>
          </Card>

          <Card>
            <SectionTitle
              title="DNS 与延迟探测"
              hint="控制域名解析策略以及真实延迟测速目标"
            />
            <SettingRow
              title="DNS 模式"
              hint="split：代理解析；fake-ip：TUN 下响应最快且支持域名防泄漏"
            >
              <Select
                value={settings.dns_mode}
                onChange={(value) =>
                  update({ dns_mode: value as AppSettings['dns_mode'] })
                }
              >
                <option value="off">关闭</option>
                <option value="split">split</option>
                <option value="fake_ip">fake-ip</option>
              </Select>
            </SettingRow>

            <div className="border-t border-line pt-4">
              <div className="text-[13.5px] font-medium text-fg">测速地址 (Probe URL)</div>
              <div className="mt-0.5 text-[12px] text-faint">
                节点真实延迟与自动选择组使用的 HTTP 204 探测地址，失焦或回车保存
              </div>
              <input
                type="url"
                value={probeUrlDraft}
                placeholder="http://www.gstatic.com/generate_204"
                onChange={(event) => setProbeUrlDraft(event.target.value)}
                onBlur={() => void commitProbeUrl()}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur()
                }}
                className="mt-2.5 w-full rounded-xl border border-line bg-panel-2 px-3 py-2 text-[12.5px] text-fg outline-none placeholder:text-faint focus:border-accent"
              />
              <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                <span className="text-[11.5px] text-faint">常用预设：</span>
                {PROBE_PRESETS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => void commitProbeUrl(preset.url)}
                    className={`rounded-lg border px-2.5 py-1 text-[11.5px] transition-colors ${
                      (probeUrlDraft || PROBE_PRESETS[0].url) === preset.url
                        ? 'border-accent/40 bg-accent-soft text-accent'
                        : 'border-line bg-panel-2 text-muted hover:border-line-strong hover:text-fg'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </Card>

          <Card className="xl:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14.5px] font-semibold text-fg">
                    高级：多核心手动覆盖
                  </span>
                  <Badge tone={hasCoreOverrides ? 'warn' : 'neutral'}>
                    {hasCoreOverrides ? '已覆盖默认调度' : '默认由系统自动调度'}
                  </Badge>
                </div>
                <p className="mt-0.5 text-[12px] text-faint">
                  日常使用无需展开或调整这些核心差异项；仅在调试特定内核行为时按需修改
                </p>
              </div>
              <div className="flex items-center gap-2">
                {hasCoreOverrides && (
                  <Button
                    onClick={() => void resetCoreNormalization()}
                    className="px-3 py-1.5 text-[12px]"
                  >
                    恢复全自动
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setShowAdvancedCore(!advancedCoreOpen)}
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel-2 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors hover:border-accent/40 hover:bg-accent-soft"
                >
                  {advancedCoreOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  {advancedCoreOpen ? '收起覆盖项' : '展开覆盖项'}
                </button>
              </div>
            </div>

            {advancedCoreOpen && (
              <div className="animate-card-expand mt-4 border-t border-line pt-2">
                <SettingRow
                  title="核心偏好"
                  hint="Smart 由选核引擎自动匹配最佳核心；固定核心会在不支持当前需求时提示报错"
                >
                  <Select
                    value={settings.core_preference ?? 'smart'}
                    onChange={(value) =>
                      update({
                        core_preference: value === 'smart' ? null : (value as CoreKind),
                      })
                    }
                  >
                    {CORES.map((core) => (
                      <option key={core ?? 'smart'} value={core ?? 'smart'}>
                        {core === null ? 'Smart（全自动推荐）' : CORE_LABEL[core]}
                      </option>
                    ))}
                  </Select>
                </SettingRow>
                <SettingRow
                  title="偏好原生 rule-set"
                  hint="仅 sing-box 原生支持；开启后 Smart Engine 会优先调度 sing-box"
                >
                  <Toggle
                    checked={settings.rule_set}
                    onChange={(rule_set) => update({ rule_set })}
                  />
                </SettingRow>
                <SettingRow
                  title="启用策略代理组"
                  hint="提供 select / url-test 自动测速与多组切换能力"
                >
                  <Toggle
                    checked={settings.proxy_groups}
                    onChange={(proxy_groups) => update({ proxy_groups })}
                  />
                </SettingRow>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'rules' && (
        <div key="rules" className="animate-page-enter space-y-4">
          <Card>
            <SectionTitle
              title="一键场景规则预设"
              hint="三核通用标准规则，100% 离线编译到 Mihomo / sing-box / Xray，无需额外下载"
              action={<Badge tone="accent">三核统一生效</Badge>}
            />
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {UNIFIED_RULE_PRESETS.map((preset) => {
                const active = isPresetActive(preset.rules)
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void toggleRulePreset(preset.label, preset.rules)}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-all duration-150 ${
                      active
                        ? 'border-accent/50 bg-accent-soft/75'
                        : 'border-line bg-panel-2/70 hover:border-line-strong hover:bg-panel-hover'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-fg">{preset.label}</div>
                      <div className="mt-0.5 text-[11.5px] text-faint">{preset.desc}</div>
                    </div>
                    <span
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                        active
                          ? 'border-accent bg-accent text-white'
                          : 'border-line bg-panel text-transparent'
                      }`}
                    >
                      <Check size={12} strokeWidth={2.6} />
                    </span>
                  </button>
                )
              })}
            </div>
          </Card>

          <Card>
            <SectionTitle
              title="统一自定义分流规则"
              hint="按从上到下顺序匹配，失焦自动校验并保存；一次编写，同时适配三个核心"
              action={<Badge tone="accent">最高优先级</Badge>}
            />
            <textarea
              value={rulesText}
              onChange={(event) => setRulesText(event.target.value)}
              onBlur={() => void commitRules()}
              spellCheck={false}
              rows={7}
              placeholder={
                '# 一行一条，三核通用标准语法\nDOMAIN-SUFFIX,corp.internal,DIRECT\nDOMAIN-KEYWORD,telemetry,PROXY\nIP-CIDR,10.0.0.0/8,DIRECT'
              }
              className="w-full resize-y rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-fg outline-none placeholder:text-faint focus:border-accent"
            />
            {rulesError ? (
              <p className="mt-2 text-[12px] text-danger">{rulesError}</p>
            ) : (
              <p className="mt-2 text-[12px] text-faint">
                优先级：自定义规则 &gt; 订阅自带规则 &gt; 软件内置分流规则。支持 DOMAIN /
                DOMAIN-SUFFIX / DOMAIN-KEYWORD / IP-CIDR / GEOSITE / GEOIP / PROCESS-NAME /
                DST-PORT，目标可写 PROXY、DIRECT 或 REJECT。
              </p>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14.5px] font-semibold text-fg">
                    高级：远程二进制规则集订阅
                  </span>
                  <Badge tone="neutral">可选</Badge>
                </div>
                <p className="mt-0.5 text-[12px] text-faint">
                  普通用户使用上方统一预设即可；仅需导入外部 .mrs / .yaml（Mihomo）或 .srs（sing-box）时展开
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRemoteRuleSets(!remoteRuleSetsOpen)}
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-panel-2 px-3 py-1.5 text-[12px] font-medium text-accent transition-colors hover:border-accent/40 hover:bg-accent-soft"
              >
                {remoteRuleSetsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                {remoteRuleSetsOpen ? '收起规则集订阅' : '展开规则集订阅'}
              </button>
            </div>

            {remoteRuleSetsOpen && (
              <div className="animate-card-expand mt-4 border-t border-line pt-4">
                <textarea
                  value={ruleSetsText}
                  onChange={(event) => setRuleSetsText(event.target.value)}
                  onBlur={() => void commitRuleSets()}
                  spellCheck={false}
                  rows={5}
                  placeholder={
                    '# 目标,类型,URL\nDIRECT,domain,https://example.com/rules/cn.mrs\nPROXY,ipcidr,https://example.com/rules/remote.srs'
                  }
                  className="w-full resize-y rounded-xl border border-line bg-panel-2 px-3.5 py-2.5 font-mono text-[12.5px] leading-relaxed text-fg outline-none placeholder:text-faint focus:border-accent"
                />
                {ruleSetsError ? (
                  <p className="mt-2 text-[12px] text-danger">{ruleSetsError}</p>
                ) : (
                  <p className="mt-2 text-[12px] text-faint">
                    格式为「目标,类型,URL」，类型支持 domain / ipcidr / classical；Xray
                    不支持远程二进制规则集。
                  </p>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'system' && (
        <div key="system" className="animate-page-enter grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card>
            <SectionTitle
              title="应用内存与数据目录"
              hint="实时统计 Rust 主进程、WebView 渲染/网络子进程与总内存开销"
              action={<MemoryStick size={15} className="text-accent" />}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-xl border border-line bg-panel-2/70 p-3">
                <div className="text-[11px] text-faint">主进程 (Rust)</div>
                <div className="mt-1 text-[17px] font-semibold text-fg tabular">
                  {formatMemory(status?.app_memory_bytes)}
                </div>
              </div>
              <div className="rounded-xl border border-line bg-panel-2/70 p-3">
                <div className="text-[11px] text-faint">WebView 子进程</div>
                <div className="mt-1 text-[17px] font-semibold text-fg tabular">
                  {formatMemory(status?.webview_memory_bytes)}
                </div>
              </div>
              <div className="rounded-xl border border-accent/30 bg-accent-soft/50 p-3">
                <div className="text-[11px] text-accent">应用总内存（含 WebView）</div>
                <div className="mt-1 text-[17px] font-semibold text-fg tabular">
                  {formatMemory(status?.process_memory_bytes)}
                </div>
              </div>
            </div>

            {runningCore && (
              <div className="mt-3 flex items-center justify-between rounded-xl border border-line bg-panel-2/50 px-3.5 py-2.5 text-[12.5px]">
                <span className="text-muted">
                  运行中核心（{CORE_LABEL[runningCore.kind]}）内存
                </span>
                <span className="font-medium text-fg tabular">
                  {formatMemory(runningCore.memory_bytes)}
                </span>
              </div>
            )}

            <div className="mt-4 border-t border-line pt-4">
              <div className="text-[12.5px] font-medium text-fg">数据目录</div>
              <div className="mt-1.5 flex items-center justify-between gap-2 rounded-xl border border-line bg-panel-2/70 px-3 py-2">
                <span className="min-w-0 truncate select-text font-mono text-[12px] text-muted">
                  {dataDir ?? '—'}
                </span>
                {dataDir && (
                  <button
                    type="button"
                    onClick={() => void copyDataDir()}
                    title="复制数据目录路径"
                    className="shrink-0 text-faint transition-colors hover:text-fg"
                  >
                    <Copy size={14} />
                  </button>
                )}
              </div>
            </div>
          </Card>

          <Card>
            <SectionTitle
              title="配置备份与恢复"
              hint="将所有配置与订阅信息导出为 JSON；导入采用合并策略，不会误删已有配置"
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void exportBackup()}
                className="flex flex-col items-start gap-2 rounded-2xl border border-line bg-panel-2/70 p-4 text-left transition-all hover:border-line-strong hover:bg-panel-hover"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-panel text-accent">
                  <Download size={16} />
                </span>
                <div>
                  <div className="text-[13.5px] font-medium text-fg">导出备份</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">保存完整设置与订阅库</div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => void importBackup()}
                className="flex flex-col items-start gap-2 rounded-2xl border border-line bg-panel-2/70 p-4 text-left transition-all hover:border-line-strong hover:bg-panel-hover"
              >
                <span className="flex h-8 w-8 items-center justify-center rounded-xl border border-line bg-panel text-accent">
                  <Upload size={16} />
                </span>
                <div>
                  <div className="text-[13.5px] font-medium text-fg">导入恢复</div>
                  <div className="mt-0.5 text-[11.5px] text-faint">从 JSON 备份合并恢复</div>
                </div>
              </button>
            </div>
          </Card>

          <div className="xl:col-span-2">
            <AppUpdate />
          </div>
        </div>
      )}
    </div>
  )
}

function AppUpdate() {
  const [checking, setChecking] = useState(false)
  const [update, setUpdate] = useState<AppUpdateInfo | null>(null)
  const [checked, setChecked] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [percent, setPercent] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function check() {
    setChecking(true)
    setError(null)
    try {
      setUpdate(await checkForUpdate())
      setChecked(true)
    } catch (problem) {
      setError(String(problem))
    } finally {
      setChecking(false)
    }
  }

  async function install() {
    setInstalling(true)
    setError(null)
    try {
      await installUpdate(setPercent)
      setError('安装完成，正在重启…')
    } catch (problem) {
      setError(String(problem))
      setInstalling(false)
    }
  }

  return (
    <Card>
      <SectionTitle
        title="应用更新"
        hint="检查并安装 TriProxy 客户端新版本；代理核心可在「仪表盘」单独更新"
      />
      <SettingRow title="客户端版本" hint="手动检查 GitHub Releases 更新">
        <div className="flex flex-wrap items-center gap-3">
          {checked && !update && (
            <Badge tone="success">已是最新版本</Badge>
          )}
          {update && !installing && (
            <Badge tone="accent">可更新到 {update.version}</Badge>
          )}
          {installing && (
            <span className="text-[12.5px] text-muted tabular">
              {percent === null ? '正在下载…' : `正在下载 ${percent.toFixed(0)}%`}
            </span>
          )}
          {update && !installing ? (
            <Button variant="primary" onClick={install}>
              下载并安装
            </Button>
          ) : (
            <Button onClick={check} disabled={checking || installing}>
              <RotateCw size={13} className={checking ? 'animate-spin' : ''} />
              {checking ? '检查中…' : '检查更新'}
            </Button>
          )}
        </div>
      </SettingRow>
      {error && (
        <SettingRow title="状态">
          <span className="max-w-[420px] text-[12.5px] text-muted">{error}</span>
        </SettingRow>
      )}
    </Card>
  )
}
