<!--
  Copyright (C) 2026 luoqingci
  SPDX-License-Identifier: GPL-3.0-or-later
  Part of TriProxy. See LICENSE and ADDITIONAL-TERMS.md.
-->

## 本次更新（v0.2.12-rc.5）

- **修复 FakeIP 缓存与 DNS 残留**：为 `sing-box` 持久启用 `experimental.cache_file`（`cache.db` / `store_fakeip` / `store_rdrc`），为 `mihomo` 启用 `profile.store-fake-ip`，并在 TUN 启停与切换时刷新系统 DNS 缓存，消除 `missing fakeip record` 报错。
- **修复 Linux 窗口尺寸与托盘行为**：Root 提权下通过 `--tray-helper` 稳定驻留托盘；修复 GTK/Wayland 下窗口自膨胀与最大化双击还原尺寸异常，统一锁定 16:10 等比例缩放。
- **三核配置归一化与界面重绘**：设置页精简为「常规与外观 / 网络与代理 / 路由与 DNS / 分流规则 / 系统与维护」，新增三核通用一键场景规则预设，将多核心覆盖与核心卡片收敛为按需展开；支持系统代理与 TUN 独立共存及应用 + WebView 真实内存分项展示（修复 Linux 线程重复累加）。
- **新增 Linux KDE Plasma 系统代理**：除 GNOME `gsettings` 外新增 `kreadconfig` / `kwriteconfig` 与 KIO D-Bus 重载支持（含 Root 会话桥接）。
- **测速与退出清理完善**：关闭应用或 `SIGINT`/`SIGTERM` 时自动停核、还原系统代理、销毁 `triproxy` TUN 网卡并复位开关；优化统一保活真实延迟测速（含 Xray）与 TCP 测速准确性。

## 下载说明

每个平台提供 `lite`（不含核心，可在设置/仪表盘下载）与 `full`（内置已校验的 Mihomo、sing-box 与 Xray）两个变体：

| 平台 | 文件 | 说明 |
|---|---|---|
| Windows | `TriProxy-<版本>-windows-x64-{lite,full}.exe` | 安装后数据位于安装目录 `data` |
| macOS (ARM64) | `TriProxy-<版本>-macos-arm64-{lite,full}.dmg` | 拖入「应用程序」，数据在 `~/Library/Application Support/TriProxy` |
| Linux (x64) | `.AppImage` / `.deb` / `.rpm` | 数据在 `~/.local/share/TriProxy`；自更新仅支持 AppImage |

> 未做代码签名：Windows SmartScreen 请点「更多信息 → 仍要运行」；macOS 首次打开请右键「打开」。CLI 与安装命令见 [README](README.md)。

## 已知限制

- **控制器差异**：Xray 无 Clash 控制器 API，支持当前节点真实延迟探测，但不支持连接列表、实时流量、批量测速与热切节点；也不支持 Hysteria2 / TUIC。
- **协议**：暂缺 WireGuard、SSH、SSR、Snell、AnyTLS。
- **高级远程规则集**：一键场景规则与自定义规则已三核统一；手动导入的外部二进制规则集仍按 `.mrs`/`.yaml`（Mihomo）与 `.srs`（sing-box）区分。
- **平台验证范围**：已在 Windows 与 Ubuntu 22.04 / 26.10（GNOME）实测；KDE Plasma 系统代理、macOS 安装包及 Fedora RPM 仍待真机点验；详细说明见 [README 已知限制](README.md#已知限制)。

## 授权

TriProxy 基于 GNU GPL v3（或更新版本）并附 GPLv3 第 7 条附加条款分发（详见 `LICENSE` 与 `ADDITIONAL-TERMS.md`）；随包核心适用各自开源协议（见包内 `cores/THIRD-PARTY-NOTICES.txt`）。
