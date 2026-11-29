<!--
  Copyright (C) 2026 luoqingci
  SPDX-License-Identifier: GPL-3.0-or-later
  Part of TriProxy. See LICENSE and ADDITIONAL-TERMS.md.
-->

## 本次更新（v0.2.12-rc.4）

**本预发布版本重点修复 Linux WebView 内存虚高与窗口双击还原问题，新增 KDE Plasma 系统代理支持，完成三核配置归一化体验升级，并同步修正已知限制说明。**

### 关键修复与架构升级

- **修复 Linux WebView 子进程内存显示异常（GB 级虚高）**：`sysinfo` 在 Linux 默认枚举内核线程（`/proc/<pid>/task/<tid>`），导致主进程与 WebKit 子进程的线程重复累加整进程 RSS；现已在内存采集路径启用 `.without_tasks()` 并过滤线程条目，仅统计真实进程树 RSS
- **修复 Linux 窗口双击最大化后无法双击还原**：最大化/全屏期间临时解除 GTK `GDK_HINT_ASPECT` 约束，并在还原时恢复最大化前的逻辑尺寸后再重新锁定 `16:10` 比例，解决 GNOME Wayland 下二次双击窗口卡在最大尺寸的问题
- **彻底解决退出清理、系统代理共存与托盘驻留（rc.1–rc.3）**：退出与 `SIGINT`/`SIGTERM` 时自动停核、还原系统代理、销毁 `triproxy` TUN 网卡并复位 TUN 开关；系统代理与 TUN 可独立开启互不关闭；Linux Root 提权下通过原桌面用户 `--tray-helper` 正常驻留托盘；修复 GTK/CSD 窗口自膨胀问题
- **新增 Linux KDE Plasma 系统代理支持**：补全 `kreadconfig6/5` + `kwriteconfig6/5` 与 KIO D-Bus 重载通知，并在 Root 提权场景通过 `runuser` 桥接原桌面会话
- **三核配置体验归一化与界面重构**：设置页重构为 5 大模块并将「内核与 DNS」升级为「路由与 DNS」，多核心手动覆盖项与远程二进制规则集收敛至折叠抽屉；新增 6 组三核通用离线一键场景分流预设；仪表盘底层核心卡片支持按需折叠；真实延迟（含 Xray 与统一保活测速）与 TCP 测速（修复 FakeIP/0ms 误判）全面改进

### 此前核心能力（v0.2.11 起）

### TUN 全局路由、离线分流与内核兼容

- **修复 TUN 全局转发与国内冷启动阻塞**：为 `sing-box` 补全 `route.auto_detect_interface` 与首条 `sniff` 规则，为 `mihomo` 在所有模式下保留 `GLOBAL` 组并补全 `sniffer`、`listen: 0.0.0.0:1053` 与 `tcp://any:53`；TUN 开启时默认升级 `DnsMode::Off` 为 `FakeIp`
- **内置分流规则 100% 离线生效**：裸配置无订阅规则时内置丰富国内直连后缀与常见海外代理规则，不再在首次启动时自动拉取 GitHub 远程规则集，彻底消除国内直连超时阻塞；仅当显式配置 `GEOSITE` / 远程规则集时才生成远程声明（并启用 `experimental.cache_file`），同时移除 `sing-box 1.14` 弃用字段 `download_detour` 与 `independent_cache`
- **高级 TUN 与热切换**：新增 `TUN 协议栈`（`mixed` / `gvisor` / `system`）、`严格路由 (strict-route)` 与 `IPv6 支持` 开关，并在支持控制器的核心启用 `PATCH /configs` 即时热切换代理模式
- **订阅策略组优先**：完整解析 Clash 订阅 `proxy-groups` 及规则/规则集引用的目标策略组，无订阅规则时自动回退至软件内置分流规则

### Linux Root 启动与权限无感集成

- **启动自动提权**：Linux 图形界面启动时自动通过 `pkexec` 弹窗提权以 `root` 运行（取消授权可优雅回退普通用户），并自动放行本地 X11/XWayland 访问；虚拟网卡统一固定命名为 `triproxy`
- **保留原用户数据与桌面代理**：以 `root` 身份运行时继续读写原桌面用户的配置目录，并通过 `runuser` 注入原用户桌面会话操作 `gsettings` 系统代理

### 对齐 FlClash 的体验与性能提升

- **规则页与节点分组**：新增「规则」页面支持查看规则来源、规则集、策略组及搜索筛选；「节点」页支持策略组标签切换、紧凑列表/网格视图与「隐藏超时」过滤
- **托盘、仪表盘与交互效率**：托盘菜单新增「规则 / 全局 / 直连」模式切换、系统代理与 TUN 开关；仪表盘新增「出口 IP 检测」、Root 权限标识与累计流量统计；支持自定义测速 URL（`probe_url`）、侧边栏快速连接、设置页即改即保存、`Ctrl/⌘+1..7` 快捷键以及长列表虚拟滚动（并支持预发布版本号的 RPM 打包）

### v0.2.0 起的功能

从「能管核心」到「能当客户端用」。v0.1.0 只有核心生命周期管理，此后补齐了订阅、配置、选核、GUI、系统代理、TUN、DNS 与分流。

**订阅与配置**

- 分享链接解析：VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / TUIC / SOCKS5 / HTTP，支持 URI 列表、base64 订阅与 Clash 配置
- URL 订阅：条件请求缓存（`ETag` / `Last-Modified`），刷新失败不会毁掉已有节点，桌面端后台按间隔刷新
- 同一份 Unified Profile 编译成三个核心各自的配置，且**由核心自己校验**后才使用

**连接与分流**

- 代理组：`AUTO`（url-test）+ `PROXY`（select），没选过节点就是自动选择
- 自定义规则（Clash 语法，一个解析器喂三个核心）与规则集订阅（按核心格式分流）
- 系统代理：绕过列表可配，崩溃后自愈，停止时自动还原
- TUN 与 DNS：三种模式，防泄漏靠让查询本身走隧道

**桌面端**

- 托盘驻留（关窗口不断网）、单实例、`triproxy://` 一键导入订阅
- 连接列表带进程与命中规则；流量曲线；节点收藏
- 配置备份 / 恢复（合并而非覆盖）、应用自更新

**平台**

- Fedora / RHEL 系：Linux 增加 `.rpm` 包；CI 在 Fedora 容器里编译并跑测试
- `triproxy doctor` 报出发行版与包族、桌面会话与托盘宿主、SELinux 状态、`/dev/net/tun`、系统代理后端
- TUN 启动前检查设备节点：缺 `/dev/net/tun` 时直接给 `sudo modprobe tun`，而不是让核心抛日志

## 下载哪一个？

每个平台都提供桌面安装包，两个变体：

| 变体 | 内容 | 适用 |
|---|---|---|
| `*-lite` | 图形界面 + 命令行，不含核心 | 首次运行在界面里点「下载核心」，或自行管理核心版本 |
| `*-full` | 同上 + `cores/` 内三个已校验的核心 | 开箱即用，首次运行无需联网 |

| 平台 | 文件 | 安装方式 |
|---|---|---|
| Windows | `TriProxy-<版本>-windows-x64-{lite,full}.exe` | 双击安装到 `C:\Program Files\TriProxy` |
| macOS (Apple Silicon) | `TriProxy-<版本>-macos-arm64-{lite,full}.dmg` | 打开后拖进「应用程序」 |
| Linux | `TriProxy-<版本>-linux-x64-{lite,full}.AppImage` / `.deb` / `.rpm` | AppImage 加执行权限直接运行；deb / rpm 用包管理器安装 |

文件名读作「平台-架构-变体」：`windows-x64-lite` 就是 Windows / 64 位 Intel / 精简版，
不用再靠扩展名反推系统。

Linux 三种格式对应三种机器：

```bash
sudo apt install ./TriProxy-<版本>-linux-x64-lite.deb    # Debian / Ubuntu
sudo dnf install ./TriProxy-<版本>-linux-x64-lite.rpm    # Fedora / RHEL / Rocky / AlmaLinux
chmod +x TriProxy-<版本>-linux-x64-lite.AppImage         # 任意发行版（需 FUSE 2）
```

Fedora 用 `.rpm`：`dnf` 装不了 `.deb`，而 AppImage 还要求 FUSE 2 在位。装完先跑一次
`triproxy doctor`——它会报出这台机器上的两件 Fedora 常见事（托盘缺 AppIndicator 扩展、
`/dev/net/tun` 不存在导致 TUN 起不来）并给出对应命令。

**命令行都在同一个包里**，与图形界面共用同一份数据，不需要单独下载。

### 数据放在哪里

| 平台 | 位置 | 说明 |
|---|---|---|
| Windows | `<安装目录>\data` | 整个应用一个文件夹；卸载会一并删除 |
| macOS | `~/Library/Application Support/TriProxy` | `.app` 是密封包，不应写入 |
| Linux | `~/.local/share/TriProxy` | 遵循 XDG 约定 |

Windows 上首次启动会把旧版 `%APPDATA%\TriProxy` 的数据自动迁移过来。

> 安装包未做代码签名：
> - Windows SmartScreen 提示「未知发布者」→ 点「更多信息 → 仍要运行」
> - macOS 首次打开提示「无法验证开发者」→ 右键点图标选「打开」

`full` 版的核心由 CI 通过 TriProxy 自身的下载与校验流程获取，SHA256 与上游 Release
一致，未经修改。程序优先使用用户自行安装的更新版本（`triproxy core install`），
其次才用随包的 `cores/`。

随包核心是独立作品，许可文本在 `cores/LICENSE-<core>.txt`，版本、来源与对应源码地址
见 `cores/THIRD-PARTY-NOTICES.txt`。

## 首次运行

```bash
triproxy doctor      # 环境自检
triproxy profile add https://example.com/sub --name my-sub --use
triproxy start mihomo --proxy
triproxy status
```

lite 版安装核心：

```bash
triproxy core install mihomo
triproxy core install sing-box
triproxy core install xray
```

中国大陆网络直连 GitHub Release 通常不可用，可用镜像或本地文件：

```bash
triproxy core install mihomo --mirror https://ghfast.top/
triproxy core install xray --file ./Xray-windows-64.zip
```

桌面客户端源码在同一仓库，`npm install && npm run tauri build` 构建。

## 已知限制

这些是当前版本已确认的边界，非遗漏：

- **Xray 没有 Clash 控制器 API**：已支持当前活动节点的**真实延迟**探测，但「实时连接列表」「实时流量流」「批量节点 URL-Test 测速」与「零重启运行时切换节点」仍仅限 Mihomo 与 sing-box；界面会说明原因
- **Xray 不支持 Hysteria2 与 TUIC**：含这两类节点的配置无法用 Xray 运行，Smart Engine 会自动避开；Xray 也不支持远程二进制规则集与复杂多策略组
- **协议**：支持 VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / TUIC，以及 SOCKS5 / HTTP 出站；仍缺 WireGuard、SSH、SSR、Snell、AnyTLS
- **高级远程二进制规则集仍按内核格式区分**：通用分流规则与「设置 → 分流规则」内置的一键场景预设已完全三核统一；仅高级用户手动导入的远程规则集订阅因上游二进制格式差异，按 `.mrs`/`.yaml`（Mihomo）与 `.srs`（sing-box）区分
- **流量曲线不落盘**：只有最近 3 分钟，关闭应用即清空
- **节点管理**：支持策略组标签切换、搜索、协议过滤、延迟/名称/收藏排序、「隐藏超时」与网格/列表视图；暂不支持手动拖拽排序
- **系统代理**：Windows 与 Linux（Ubuntu 22.04 / 26.10 GNOME `gsettings`）实测可用；Linux 下已同步支持 KDE Plasma（`kioslaverc` + KIO D-Bus 通知）与 Root 提权会话桥接，KDE 与 macOS `networksetup` 仍待真机点验
- **托盘与窗口**：Windows 与 Linux（Ubuntu 22.04 / 26.10 Desktop，含 Root 提权自动拉起非特权托盘助手）实测正常；macOS 未真机点验。没有托盘环境时应用退回「关闭即退出」。Fedora Workstation 默认不带 AppIndicator 扩展，需自行安装 `gnome-shell-extension-appindicator`
- **Linux 的应用内自更新只对 AppImage 有效**：`.deb` / `.rpm` 装的那份用包管理器升级（`sudo dnf upgrade tri-proxy` / `sudo apt install --only-upgrade tri-proxy`）
- **Fedora 的 RPM 与 macOS 安装包仍未经真机实测**：由 CI 构建并校验载荷与依赖，如安装异常请反馈
- **深链接只在 Windows 上真机验证过**：macOS 与 Linux 注册逻辑尚未逐环境真机点验
- **开机自启在 Windows 上会弹一次 UAC**（应用清单要求管理员权限）；改用计划任务可以静默启动，尚未做

## 授权

TriProxy 以 GNU GPL v3（或更新版本）发布，并附 GPLv3 第 7 条附加条款：
分发须保留版权与许可声明；分发修改版须更换名称，不得暗示与原版同源或获得原作者支持。
详见 `LICENSE` 与 `ADDITIONAL-TERMS.md`。

随包分发的核心是独立作品，适用各自授权（Mihomo GPL-3.0、sing-box GPL-3.0-or-later、
Xray MPL-2.0），完整来源、版本与对应源码地址见包内 `cores/THIRD-PARTY-NOTICES.txt`。
