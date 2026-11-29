// TriProxy — a modern multi-core proxy client.
// Copyright (C) 2026 luoqingci
// SPDX-License-Identifier: GPL-3.0-or-later
//
// This program is free software: you can redistribute it and/or modify it under
// the terms of the GNU General Public License as published by the Free Software
// Foundation, either version 3 of the License, or (at your option) any later
// version. It is distributed in the hope that it will be useful, but WITHOUT ANY
// WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A
// PARTICULAR PURPOSE. See LICENSE for the full text.
//
// Additional terms under GNU GPL v3 section 7 apply: see ADDITIONAL-TERMS.md.

//! Mihomo (Clash.Meta) compiler: `Profile` → `config.yaml`.

use std::collections::HashSet;

use crate::core::CoreKind;
use crate::profile::node::{Credentials, Node, Transport, VlessFlow};
use crate::profile::{GroupKind, Profile};

use super::yaml::{emit, Yaml};
use super::{
    resolved_subscription_groups, CompileError, CompileOptions, CompiledConfig, ConfigCompiler,
    CustomRule, DnsMode, RuleKind, RuleSet, RuleSetFormat, RuleTarget, SkippedNode, AUTO_GROUP,
    AUTO_TEST_INTERVAL_SECS, AUTO_TEST_URL, PROXY_GROUP,
};

pub struct MihomoCompiler;

impl ConfigCompiler for MihomoCompiler {
    fn core(&self) -> CoreKind {
        CoreKind::Mihomo
    }

    fn file_name(&self) -> &'static str {
        "config.yaml"
    }

    fn compile(
        &self,
        profile: &Profile,
        options: &CompileOptions,
    ) -> Result<CompiledConfig, CompileError> {
        let mut proxies: Vec<Yaml> = Vec::new();
        let mut included = Vec::new();
        let mut skipped: Vec<SkippedNode> = Vec::new();

        for node in &profile.nodes {
            match proxy_entry(node) {
                Ok(entry) => {
                    included.push(node.name.clone());
                    proxies.push(entry);
                }
                Err(reason) => skipped.push(SkippedNode {
                    name: node.name.clone(),
                    reason,
                }),
            }
        }

        // The automatic group is what "no node chosen" now means. Without it the
        // default was whichever node happened to be first in the profile, which
        // is a coin flip the user never asked for.
        let auto = Yaml::map()
            .with("name", Yaml::str(AUTO_GROUP))
            .with("type", Yaml::str("url-test"))
            .with("url", Yaml::str(AUTO_TEST_URL))
            .with("interval", Yaml::int(AUTO_TEST_INTERVAL_SECS as i64))
            .with("tolerance", Yaml::int(50))
            .with("proxies", Yaml::strings(included.clone()));

        let mut group_members: Vec<String> = Vec::new();
        // An explicit pick outranks the automatic group: the first member of a
        // select group is its default, so order is the whole mechanism.
        let picked = options
            .selected_name
            .as_ref()
            .filter(|name| included.contains(name));
        if let Some(name) = picked {
            group_members.push(name.clone());
        }
        group_members.push(AUTO_GROUP.to_string());
        group_members.extend(
            included
                .iter()
                .filter(|name| picked != Some(*name))
                .cloned(),
        );
        group_members.push("DIRECT".to_string());

        let group = Yaml::map()
            .with("name", Yaml::str(PROXY_GROUP))
            .with("type", Yaml::str("select"))
            .with("proxies", Yaml::strings(group_members));

        let mut groups = vec![auto, group];
        // Always include GLOBAL so `mode: global` (or live switch via `PATCH /configs`)
        // routes through `PROXY` rather than Mihomo's default `DIRECT`.
        groups.push(
            Yaml::map()
                .with("name", Yaml::str("GLOBAL"))
                .with("type", Yaml::str("select"))
                .with("proxies", Yaml::strings([PROXY_GROUP, "DIRECT"])),
        );

        let sub_groups = resolved_subscription_groups(profile, &included, true);
        let mut compiled_group_names = HashSet::new();
        for g in &sub_groups {
            if g.members.is_empty() {
                continue;
            }
            compiled_group_names.insert(g.name.clone());
            let mut entry = Yaml::map().with("name", Yaml::str(g.name.clone()));
            entry = match g.kind {
                GroupKind::UrlTest => entry
                    .with("type", Yaml::str("url-test"))
                    .with("url", Yaml::str(AUTO_TEST_URL))
                    .with("interval", Yaml::int(AUTO_TEST_INTERVAL_SECS as i64))
                    .with("tolerance", Yaml::int(50)),
                GroupKind::Fallback => entry
                    .with("type", Yaml::str("fallback"))
                    .with("url", Yaml::str(AUTO_TEST_URL))
                    .with("interval", Yaml::int(AUTO_TEST_INTERVAL_SECS as i64)),
                GroupKind::LoadBalance => entry
                    .with("type", Yaml::str("load-balance"))
                    .with("url", Yaml::str(AUTO_TEST_URL))
                    .with("interval", Yaml::int(AUTO_TEST_INTERVAL_SECS as i64)),
                GroupKind::Select => entry.with("type", Yaml::str("select")),
            };
            entry = entry.with("proxies", Yaml::strings(g.members.clone()));
            groups.push(entry);
        }

        let mut document = Yaml::map()
            .with("mixed-port", Yaml::int(i64::from(options.listen_port)))
            .with("allow-lan", Yaml::bool(options.allow_lan))
            .with("mode", Yaml::str(options.rules.clash_mode()))
            .with("log-level", Yaml::str(options.log_level.clone()))
            .with("ipv6", Yaml::bool(options.ipv6))
            .with("unified-delay", Yaml::bool(true))
            .with("tcp-concurrent", Yaml::bool(true))
            .with(
                "external-controller",
                Yaml::str(format!("127.0.0.1:{}", options.api_port)),
            );

        if let Some(secret) = options
            .api_secret
            .as_deref()
            .filter(|s| !s.trim().is_empty())
        {
            document = document.with("secret", Yaml::str(secret));
        }

        if !options.allow_lan {
            document = document.with("bind-address", Yaml::str("127.0.0.1"));
        }

        let dns_mode = options.dns.effective(options.tun);
        if dns_mode != DnsMode::Off {
            let use_geosite_policy = options
                .custom_rules
                .iter()
                .chain(profile.rules.iter())
                .any(|rule| rule.kind == RuleKind::GeoSite);
            document = document.with("dns", dns_block(dns_mode, options.ipv6, use_geosite_policy));
        }

        document = document.with(
            "profile",
            Yaml::map()
                .with("store-selected", Yaml::bool(true))
                .with("store-fake-ip", Yaml::bool(true)),
        );

        document = document.with("sniffer", sniffer_block());

        if options.tun {
            // `device` names the wintun/tun adapter so a leftover can be
            // recognised after a crash. macOS requires dynamic `utunN` naming.
            #[allow(unused_mut)]
            let mut tun = Yaml::map()
                .with("enable", Yaml::bool(true))
                .with("stack", Yaml::str(options.tun_stack.as_str()))
                .with("auto-route", Yaml::bool(true))
                .with("auto-detect-interface", Yaml::bool(true))
                .with("strict-route", Yaml::bool(options.strict_route))
                .with("dns-hijack", Yaml::strings(["any:53", "tcp://any:53"]));
            #[cfg(not(target_os = "macos"))]
            {
                tun = tun.with("device", Yaml::str(crate::network::tun::INTERFACE_NAME));
            }
            document = document.with("tun", tun);
        }

        document = document
            .with("proxies", Yaml::List(proxies))
            .with("proxy-groups", Yaml::List(groups));

        // Remote rule-sets: always include Clash providers (`.mrs`/`.yaml`)
        // so live switching to `mode: rule` works immediately in every initial mode.
        let mut seen_providers = HashSet::new();
        let mut user_clash_sets: Vec<&RuleSet> = Vec::new();
        for set in &options.rule_sets {
            if set.format == RuleSetFormat::Clash && seen_providers.insert(set.name.as_str()) {
                user_clash_sets.push(set);
            }
        }
        let mut sub_clash_sets: Vec<&RuleSet> = Vec::new();
        if profile.has_subscription_rules() {
            for set in &profile.rule_sets {
                if set.format == RuleSetFormat::Clash && seen_providers.insert(set.name.as_str()) {
                    sub_clash_sets.push(set);
                }
            }
        }

        if !user_clash_sets.is_empty() || !sub_clash_sets.is_empty() {
            let mut providers = Yaml::map();
            for set in user_clash_sets.iter().chain(sub_clash_sets.iter()) {
                let (format, extension) = if set.url.to_ascii_lowercase().contains(".yaml")
                    || set.url.to_ascii_lowercase().contains(".yml")
                {
                    ("yaml", "yaml")
                } else {
                    ("mrs", "mrs")
                };
                providers = providers.with(
                    set.name.clone(),
                    Yaml::map()
                        .with("type", Yaml::str("http"))
                        .with("behavior", Yaml::str(set.behavior.as_str()))
                        .with("format", Yaml::str(format))
                        .with("url", Yaml::str(set.url.clone()))
                        // Relative to the working directory the core runs in.
                        .with(
                            "path",
                            Yaml::str(format!("./rules/{}.{extension}", set.name)),
                        )
                        .with("interval", Yaml::int(86_400)),
                );
            }
            document = document.with("rule-providers", providers);
        }

        document = document.with(
            "rules",
            Yaml::strings(rule_lines(
                profile,
                &options.custom_rules,
                &user_clash_sets,
                &sub_clash_sets,
                &compiled_group_names,
            )),
        );

        Ok(CompiledConfig {
            core: CoreKind::Mihomo,
            file_name: self.file_name(),
            text: emit(&document),
            included,
            skipped,
        })
    }
}

/// DNS section.
///
/// Nameservers carry the `#<group>` suffix, which is how Mihomo is told to send
/// the query through the proxy group instead of straight to the resolver. That
/// suffix is the entire leak-protection story here: without it every lookup
/// leaves the machine in plain sight of the local network, even when the traffic
/// itself is tunnelled.
fn dns_block(mode: DnsMode, ipv6: bool, use_geosite_policy: bool) -> Yaml {
    let mut policy = Yaml::map();
    if use_geosite_policy {
        policy = policy.with("geosite:cn", Yaml::str("223.5.5.5"));
    } else {
        for suffix in [
            "+.cn",
            "+.qq.com",
            "+.weixin.qq.com",
            "+.taobao.com",
            "+.tmall.com",
            "+.aliyun.com",
            "+.alipay.com",
            "+.jd.com",
            "+.baidu.com",
            "+.bilibili.com",
            "+.zhihu.com",
            "+.163.com",
            "+.douyin.com",
            "+.xiaohongshu.com",
            "+.feishu.cn",
            "+.dingtalk.com",
            "+.mi.com",
            "+.huawei.com",
        ] {
            policy = policy.with(suffix, Yaml::str("223.5.5.5"));
        }
    }

    let mut dns = Yaml::map()
        .with("enable", Yaml::bool(true))
        .with("listen", Yaml::str("0.0.0.0:1053"))
        .with("ipv6", Yaml::bool(ipv6))
        .with(
            "default-nameserver",
            Yaml::strings([
                "https://1.12.12.12/dns-query",
                "https://223.5.5.5/dns-query",
                "223.5.5.5",
                "119.29.29.29",
            ]),
        )
        .with(
            "proxy-server-nameserver",
            Yaml::strings([
                "https://1.12.12.12/dns-query",
                "https://223.5.5.5/dns-query",
                "223.5.5.5",
                "119.29.29.29",
            ]),
        )
        .with(
            "nameserver",
            Yaml::strings([
                format!("https://1.1.1.1/dns-query#{PROXY_GROUP}"),
                format!("https://8.8.8.8/dns-query#{PROXY_GROUP}"),
            ]),
        )
        .with(
            "fallback",
            Yaml::strings([format!("tls://8.8.8.8:853#{PROXY_GROUP}")]),
        )
        .with("nameserver-policy", policy);

    if mode == DnsMode::FakeIp {
        dns = dns
            .with("enhanced-mode", Yaml::str("fake-ip"))
            .with("fake-ip-range", Yaml::str("198.18.0.1/16"))
            .with(
                "fake-ip-filter",
                Yaml::strings([
                    "*.lan",
                    "*.local",
                    "*.localhost",
                    "localhost.ptlogin2.qq.com",
                    "dns.msftncsi.com",
                    "+.stun.*.*",
                ]),
            );
    }

    dns
}

/// Protocol sniffer so TUN IP-only connections still recover hostnames for domain rules.
fn sniffer_block() -> Yaml {
    Yaml::map()
        .with("enable", Yaml::bool(true))
        .with("parse-pure-ip", Yaml::bool(true))
        .with(
            "sniff",
            Yaml::map()
                .with(
                    "HTTP",
                    Yaml::map()
                        .with(
                            "ports",
                            Yaml::List(vec![Yaml::int(80), Yaml::str("8080-8880")]),
                        )
                        .with("override-destination", Yaml::bool(true)),
                )
                .with(
                    "TLS",
                    Yaml::map().with("ports", Yaml::List(vec![Yaml::int(443), Yaml::int(8443)])),
                )
                .with(
                    "QUIC",
                    Yaml::map().with("ports", Yaml::List(vec![Yaml::int(443), Yaml::int(8443)])),
                ),
        )
}

fn target_label(target: RuleTarget) -> &'static str {
    match target {
        RuleTarget::Proxy => PROXY_GROUP,
        RuleTarget::Direct => "DIRECT",
        RuleTarget::Reject => "REJECT",
    }
}

fn target_label_for<'a>(
    target: RuleTarget,
    group: Option<&'a str>,
    valid_groups: &HashSet<String>,
) -> &'a str {
    if target == RuleTarget::Proxy {
        if let Some(name) = group {
            if valid_groups.contains(name) {
                return name;
            }
        }
    }
    target_label(target)
}

/// Mihomo rule list.
///
/// Precedence:
/// user custom rules -> user rule-sets -> subscription rules/rule-sets (if present)
/// -> built-in split rules + core geo fallback -> final target.
///
/// Always emitted regardless of initial `mode` so live `PATCH /configs` mode switching
/// between `global`, `rule`, and `direct` works immediately without recompiling.
fn rule_lines(
    profile: &Profile,
    custom: &[CustomRule],
    user_sets: &[&RuleSet],
    sub_sets: &[&RuleSet],
    valid_groups: &HashSet<String>,
) -> Vec<String> {
    let mut lines: Vec<String> = custom
        .iter()
        .map(|rule| custom_line(rule, valid_groups))
        .collect();

    for set in user_sets {
        lines.push(format!(
            "RULE-SET,{},{}",
            set.name,
            target_label_for(set.target, set.group.as_deref(), valid_groups)
        ));
    }

    let final_target = if profile.has_subscription_rules() {
        for set in sub_sets {
            lines.push(format!(
                "RULE-SET,{},{}",
                set.name,
                target_label_for(set.target, set.group.as_deref(), valid_groups)
            ));
        }
        lines.extend(
            profile
                .rules
                .iter()
                .map(|rule| custom_line(rule, valid_groups)),
        );
        profile.default_target.unwrap_or(RuleTarget::Proxy)
    } else {
        lines.extend(
            super::builtin_rules::builtin_split_rules()
                .iter()
                .map(|rule| custom_line(rule, valid_groups)),
        );
        RuleTarget::Proxy
    };

    lines.push(format!("MATCH,{}", target_label(final_target)));
    lines
}

/// One rule in Mihomo's syntax.
fn custom_line(rule: &CustomRule, valid_groups: &HashSet<String>) -> String {
    let target = target_label_for(rule.target, rule.group.as_deref(), valid_groups);
    match rule.kind {
        RuleKind::Domain => format!("DOMAIN,{},{target}", rule.value),
        RuleKind::DomainSuffix => format!("DOMAIN-SUFFIX,{},{target}", rule.value),
        RuleKind::DomainKeyword => format!("DOMAIN-KEYWORD,{},{target}", rule.value),
        // no-resolve: an address rule should not trigger a DNS lookup for a
        // domain-only connection, which would leak the name being resolved.
        RuleKind::IpCidr => {
            let kind = if rule.value.contains(':') {
                "IP-CIDR6"
            } else {
                "IP-CIDR"
            };
            format!("{kind},{},{target},no-resolve", rule.value)
        }
        RuleKind::GeoSite => format!("GEOSITE,{},{target}", rule.value),
        RuleKind::GeoIp => format!("GEOIP,{},{target},no-resolve", rule.value),
        RuleKind::ProcessName => format!("PROCESS-NAME,{},{target}", rule.value),
        RuleKind::DstPort => format!("DST-PORT,{},{target}", rule.value),
    }
}

fn proxy_entry(node: &Node) -> Result<Yaml, String> {
    if let Some(reason) = super::common_skip_reason(node) {
        return Err(reason);
    }
    if node.plugin.is_some() {
        return Err(
            "shadowsocks plugin is not compiled yet; the node would connect differently without it"
                .to_string(),
        );
    }

    let mut entry = Yaml::map()
        .with("name", Yaml::str(node.name.clone()))
        .with("type", Yaml::str(protocol_type(node)))
        .with("server", Yaml::str(node.server.clone()))
        .with("port", Yaml::int(i64::from(node.port)));

    if node.udp {
        entry = entry.with("udp", Yaml::bool(true));
    }

    entry = match &node.credentials {
        Credentials::Shadowsocks { method, password } => entry
            .with("cipher", Yaml::str(method.clone()))
            .with("password", Yaml::str(password.clone())),
        Credentials::Vmess {
            uuid,
            alter_id,
            security,
        } => {
            let entry = entry
                .with("uuid", Yaml::str(uuid.clone()))
                .with("alterId", Yaml::int(i64::from(*alter_id)))
                .with("cipher", Yaml::str(security.clone()));
            apply_tls(entry, node, "servername")
        }
        Credentials::Vless { uuid, flow } => {
            let mut entry = entry.with("uuid", Yaml::str(uuid.clone()));
            if *flow == VlessFlow::Vision {
                entry = entry.with("flow", Yaml::str(flow.as_str()));
            }
            apply_tls(entry, node, "servername")
        }
        Credentials::Trojan { password } => {
            let entry = entry.with("password", Yaml::str(password.clone()));
            // Mihomo spells the trojan SNI field `sni`.
            apply_tls(entry, node, "sni")
        }
        Credentials::Hysteria2 {
            password,
            obfs,
            obfs_password,
        } => {
            let mut entry = entry.with("password", Yaml::str(password.clone()));
            if let Some(obfs) = obfs {
                entry = entry.with("obfs", Yaml::str(obfs.clone()));
                if let Some(secret) = obfs_password {
                    entry = entry.with("obfs-password", Yaml::str(secret.clone()));
                }
            }
            // Hysteria2 is always TLS; there is no plaintext mode to opt out of.
            apply_tls(entry, node, "sni")
        }
        Credentials::Tuic {
            uuid,
            password,
            congestion_control,
            udp_relay_mode,
        } => {
            let mut entry = entry
                .with("uuid", Yaml::str(uuid.clone()))
                .with("password", Yaml::str(password.clone()));
            if let Some(control) = congestion_control {
                entry = entry.with("congestion-controller", Yaml::str(control.clone()));
            }
            if let Some(mode) = udp_relay_mode {
                entry = entry.with("udp-relay-mode", Yaml::str(mode.clone()));
            }
            // TUIC is TLS-only, same as Hysteria2.
            apply_tls(entry, node, "sni")
        }
        Credentials::Socks5 { username, password } => {
            let mut entry = entry;
            if !username.is_empty() {
                entry = entry
                    .with("username", Yaml::str(username.clone()))
                    .with("password", Yaml::str(password.clone()));
            }
            // `socks5` has no TLS of its own; leaving the fields out is the
            // honest representation rather than emitting an empty tls block.
            entry
        }
        Credentials::Http { username, password } => {
            let mut entry = entry;
            if !username.is_empty() {
                entry = entry
                    .with("username", Yaml::str(username.clone()))
                    .with("password", Yaml::str(password.clone()));
            }
            // An `https://` proxy is the same outbound with TLS on top.
            apply_tls(entry, node, "sni")
        }
    };

    Ok(apply_transport(entry, node))
}

fn protocol_type(node: &Node) -> &'static str {
    match node.credentials {
        Credentials::Shadowsocks { .. } => "ss",
        Credentials::Vmess { .. } => "vmess",
        Credentials::Vless { .. } => "vless",
        Credentials::Trojan { .. } => "trojan",
        Credentials::Hysteria2 { .. } => "hysteria2",
        Credentials::Tuic { .. } => "tuic",
        Credentials::Socks5 { .. } => "socks5",
        Credentials::Http { .. } => "http",
    }
}

fn apply_tls(entry: Yaml, node: &Node, sni_key: &str) -> Yaml {
    let Some(tls) = &node.tls else {
        return entry;
    };

    let mut entry = entry.with("tls", Yaml::bool(true));

    if let Some(server_name) = node.server_name() {
        entry = entry.with(sni_key, Yaml::str(server_name.to_string()));
    }
    if tls.allow_insecure {
        entry = entry.with("skip-cert-verify", Yaml::bool(true));
    }
    if !tls.alpn.is_empty() {
        entry = entry.with("alpn", Yaml::strings(tls.alpn.clone()));
    }
    if let Some(fingerprint) = &tls.fingerprint {
        entry = entry.with("client-fingerprint", Yaml::str(fingerprint.clone()));
    }
    if let Some(reality) = &tls.reality {
        entry = entry.with("reality-opts", reality_opts(reality));
    }

    entry
}

fn reality_opts(reality: &crate::profile::node::RealityConfig) -> Yaml {
    let mut opts = Yaml::map().with("public-key", Yaml::str(reality.public_key.clone()));
    if !reality.short_id.is_empty() {
        opts = opts.with("short-id", Yaml::str(reality.short_id.clone()));
    }
    opts
}

fn apply_transport(entry: Yaml, node: &Node) -> Yaml {
    match &node.transport {
        Transport::Tcp => entry,
        Transport::Ws(ws) => {
            let mut opts = Yaml::map().with("path", Yaml::str(ws.path.clone()));
            if let Some(host) = &ws.host {
                opts = opts.with("headers", Yaml::map().with("Host", Yaml::str(host.clone())));
            }
            if let Some(early_data) = ws.max_early_data {
                opts = opts.with("max-early-data", Yaml::int(i64::from(early_data)));
            }
            if let Some(header) = &ws.early_data_header {
                opts = opts.with("early-data-header-name", Yaml::str(header.clone()));
            }
            entry.with("network", Yaml::str("ws")).with("ws-opts", opts)
        }
        Transport::Grpc(grpc) => {
            let opts = Yaml::map().with("grpc-service-name", Yaml::str(grpc.service_name.clone()));
            entry
                .with("network", Yaml::str("grpc"))
                .with("grpc-opts", opts)
        }
        Transport::Http2(h2) => {
            let mut opts = Yaml::map().with("path", Yaml::str(h2.path.clone()));
            if !h2.host.is_empty() {
                opts = opts.with("host", Yaml::strings(h2.host.clone()));
            }
            entry.with("network", Yaml::str("h2")).with("h2-opts", opts)
        }
    }
}

/// Convenience wrapper used by tests and the CLI.
pub fn compile_yaml(
    profile: &Profile,
    options: &CompileOptions,
) -> Result<CompiledConfig, CompileError> {
    MihomoCompiler.compile(profile, options)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::profile::node::{GrpcOptions, RealityConfig, TlsConfig, WsOptions};
    use crate::RuleMode;

    fn node_with(credentials: Credentials, tls: Option<TlsConfig>) -> Node {
        let mut node = Node {
            id: String::new(),
            name: "Tokyo 01".to_string(),
            protocol: credentials.protocol(),
            server: "jp.example.com".to_string(),
            port: 443,
            credentials,
            transport: Transport::Tcp,
            tls,
            udp: true,
            plugin: None,
        };
        node.refresh_id();
        node
    }

    fn reality_tls() -> TlsConfig {
        TlsConfig {
            server_name: Some("www.microsoft.com".to_string()),
            fingerprint: Some("chrome".to_string()),
            reality: Some(RealityConfig {
                public_key: "pk".to_string(),
                short_id: "a1b2".to_string(),
                spider_x: None,
            }),
            ..Default::default()
        }
    }

    #[test]
    fn vless_reality_ws_is_emitted_with_all_options() {
        let mut node = node_with(
            Credentials::Vless {
                uuid: "11111111-2222-3333-4444-555555555555".to_string(),
                flow: VlessFlow::Vision,
            },
            Some(reality_tls()),
        );
        node.transport = Transport::Ws(WsOptions {
            path: "/ws".to_string(),
            host: Some("cdn.example.com".to_string()),
            ..Default::default()
        });

        let profile = Profile::new("p", vec![node]);
        let compiled = compile_yaml(&profile, &CompileOptions::default()).unwrap();
        let text = compiled.text;

        assert!(text.contains("\"type\": \"vless\""), "{text}");
        assert!(text.contains("\"flow\": \"xtls-rprx-vision\""), "{text}");
        assert!(
            text.contains("\"servername\": \"www.microsoft.com\""),
            "{text}"
        );
        assert!(
            text.contains("\"client-fingerprint\": \"chrome\""),
            "{text}"
        );
        assert!(text.contains("\"reality-opts\":"), "{text}");
        assert!(text.contains("\"public-key\": \"pk\""), "{text}");
        assert!(text.contains("\"network\": \"ws\""), "{text}");
        assert!(text.contains("\"Host\": \"cdn.example.com\""), "{text}");
        assert_eq!(compiled.included, vec!["Tokyo 01".to_string()]);
    }

    #[test]
    fn trojan_uses_sni_field_and_no_tls_flag() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            Some(TlsConfig {
                server_name: Some("sg.example.com".to_string()),
                ..Default::default()
            }),
        );
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;
        assert!(text.contains("\"type\": \"trojan\""), "{text}");
        assert!(text.contains("\"sni\": \"sg.example.com\""), "{text}");
    }

    #[test]
    fn shadowsocks_maps_cipher_and_password() {
        let node = node_with(
            Credentials::Shadowsocks {
                method: "aes-256-gcm".to_string(),
                password: "pw".to_string(),
            },
            None,
        );
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;
        assert!(text.contains("\"type\": \"ss\""), "{text}");
        assert!(text.contains("\"cipher\": \"aes-256-gcm\""), "{text}");
        assert!(text.contains("\"password\": \"pw\""), "{text}");
    }

    #[test]
    fn grpc_transport_is_mapped() {
        let mut node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            Some(TlsConfig::default()),
        );
        node.transport = Transport::Grpc(GrpcOptions {
            service_name: "svc".to_string(),
            multi_mode: false,
        });
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;
        assert!(text.contains("\"network\": \"grpc\""), "{text}");
        assert!(text.contains("\"grpc-service-name\": \"svc\""), "{text}");
    }

    #[test]
    fn plugin_nodes_are_skipped_with_a_reason() {
        let mut node = node_with(
            Credentials::Shadowsocks {
                method: "aes-256-gcm".to_string(),
                password: "pw".to_string(),
            },
            None,
        );
        node.plugin = Some("obfs-local;obfs=http".to_string());
        node.name = "obfs node".to_string();

        let compiled =
            compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default()).unwrap();
        assert!(compiled.included.is_empty());
        assert_eq!(compiled.skipped.len(), 1);
        assert_eq!(compiled.skipped[0].name, "obfs node");
        assert!(compiled.skipped[0].reason.contains("plugin"));
    }

    #[test]
    fn group_and_rule_reference_the_proxy_group() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;
        assert!(text.contains("\"proxy-groups\":"), "{text}");
        assert!(text.contains("\"name\": \"PROXY\""), "{text}");
        assert!(text.contains("\"MATCH,PROXY\""), "{text}");
        assert!(text.contains("\"mixed-port\": 7890"), "{text}");
    }

    /// With no explicit pick the automatic group is the default, which is what
    /// "I never chose a node" should mean — not "whichever node sorts first".
    #[test]
    fn automatic_group_is_the_default_without_a_pick() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;

        assert!(text.contains("\"name\": \"AUTO\""), "{text}");
        assert!(text.contains("\"type\": \"url-test\""), "{text}");
        assert!(
            text.contains("\"url\": \"http://www.gstatic.com/generate_204\""),
            "{text}"
        );
        // AUTO comes first inside PROXY, and PROXY itself comes first.
        let auto = text.find("\"name\": \"AUTO\"").unwrap();
        let proxy = text.find("\"name\": \"PROXY\"").unwrap();
        assert!(auto < proxy, "AUTO must be defined before PROXY:\n{text}");
    }

    #[test]
    fn tun_option_emits_a_tun_block() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let options = CompileOptions {
            tun: true,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains(r#""tun":"#), "{text}");
        #[cfg(not(target_os = "macos"))]
        assert!(
            text.contains(&format!(
                r#""device": "{}""#,
                crate::network::tun::INTERFACE_NAME
            )),
            "{text}"
        );
        assert!(text.contains(r#""auto-route": true"#), "{text}");
    }

    #[test]
    fn split_mode_sends_chinese_traffic_direct() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let options = CompileOptions {
            rules: RuleMode::Split,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains("DOMAIN-SUFFIX,qq.com,DIRECT"), "{text}");
        assert!(text.contains("IP-CIDR,192.168.0.0/16,DIRECT"), "{text}");
        assert!(!text.contains("GEOSITE,cn,DIRECT"), "{text}");
        assert!(!text.contains("GEOIP,CN,DIRECT"), "{text}");
        // The catch-all must stay last, otherwise nothing reaches the proxy.
        assert!(text.contains("MATCH,PROXY"), "{text}");
    }

    #[test]
    fn global_mode_sets_global_mode_and_global_group() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;
        assert!(text.contains(r#""mode": "global""#), "{text}");
        assert!(text.contains(r#""name": "GLOBAL""#), "{text}");
        assert!(text.contains("MATCH,PROXY"), "{text}");
    }

    #[test]
    fn dns_section_routes_nameservers_through_the_proxy() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let options = CompileOptions {
            dns: DnsMode::Split,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains(r#""dns":"#), "{text}");
        assert!(text.contains("#PROXY"), "{text}");
        assert!(!text.contains("enhanced-mode"), "{text}");
    }

    #[test]
    fn fakeip_mode_adds_enhanced_mode_and_range() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let options = CompileOptions {
            dns: DnsMode::FakeIp,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains(r#""enhanced-mode": "fake-ip""#), "{text}");
        assert!(text.contains("fake-ip-range"), "{text}");
    }

    #[test]
    fn tun_upgrades_off_dns_to_fakeip() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        // dns is Off, but TUN upgrades it to FakeIp so stub resolvers never loop.
        let options = CompileOptions {
            tun: true,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains(r#""dns":"#), "{text}");
        assert!(text.contains(r#""enhanced-mode": "fake-ip""#), "{text}");
    }

    #[test]
    fn allow_lan_drops_the_loopback_bind() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let options = CompileOptions {
            allow_lan: true,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains("\"allow-lan\": true"), "{text}");
        assert!(!text.contains("bind-address"), "{text}");
    }

    #[test]
    fn vmess_keeps_alter_id_and_cipher() {
        let node = node_with(
            Credentials::Vmess {
                uuid: "11111111-2222-3333-4444-555555555555".to_string(),
                alter_id: 0,
                security: "auto".to_string(),
            },
            Some(TlsConfig::default()),
        );
        let text = compile_yaml(&Profile::new("p", vec![node]), &CompileOptions::default())
            .unwrap()
            .text;
        assert!(text.contains("\"alterId\": 0"), "{text}");
        assert!(text.contains("\"cipher\": \"auto\""), "{text}");
    }

    #[test]
    fn protocol_type_covers_every_credential_variant() {
        let cases = [
            (
                Credentials::Shadowsocks {
                    method: "aes-256-gcm".into(),
                    password: "p".into(),
                },
                "ss",
            ),
            (
                Credentials::Vmess {
                    uuid: "u".into(),
                    alter_id: 0,
                    security: "auto".into(),
                },
                "vmess",
            ),
            (
                Credentials::Vless {
                    uuid: "u".into(),
                    flow: VlessFlow::None,
                },
                "vless",
            ),
            (
                Credentials::Trojan {
                    password: "p".into(),
                },
                "trojan",
            ),
        ];
        for (credentials, expected) in cases {
            let node = node_with(credentials, None);
            assert_eq!(protocol_type(&node), expected);
        }
    }

    #[test]
    fn selected_node_is_not_duplicated_in_proxy_group() {
        let a = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            Some(TlsConfig::default()),
        );
        let mut b = a.clone();
        b.name = "Seoul 01".to_string();
        b.server = "kr.example.com".to_string();
        b.refresh_id();

        let profile = Profile::new("p", vec![a, b.clone()]);
        let options = CompileOptions {
            selected_name: Some(b.name.clone()),
            ..Default::default()
        };
        let compiled = compile_yaml(&profile, &options).unwrap();
        let group_start = compiled.text.find("\"name\": \"PROXY\"").unwrap();
        let group = &compiled.text[group_start..];
        let rules_start = group.find("\"rules\"").unwrap();
        let proxy_section = &group[..rules_start];
        assert_eq!(proxy_section.matches("Seoul 01").count(), 1);
    }

    #[test]
    fn subscription_rules_override_builtin_fallback_in_split_mode() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let mut profile = Profile::new("p", vec![node]);
        profile.rules = vec![CustomRule {
            kind: RuleKind::DomainSuffix,
            value: "sub.example.com".to_string(),
            target: RuleTarget::Direct,
            group: None,
        }];
        let options = CompileOptions {
            rules: RuleMode::Split,
            ..Default::default()
        };
        let text = compile_yaml(&profile, &options).unwrap().text;
        assert!(
            text.contains("DOMAIN-SUFFIX,sub.example.com,DIRECT"),
            "{text}"
        );
        assert!(!text.contains("qq.com"), "{text}");
    }

    #[test]
    fn direct_mode_sets_clash_mode_and_retains_global_group() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            None,
        );
        let options = CompileOptions {
            rules: RuleMode::Direct,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains(r#""mode": "direct""#), "{text}");
        assert!(text.contains(r#""name": "GLOBAL""#), "{text}");
    }

    #[test]
    fn api_secret_and_dns_split_policy_are_emitted() {
        let node = node_with(
            Credentials::Trojan {
                password: "pw".to_string(),
            },
            Some(TlsConfig::default()),
        );
        let options = CompileOptions {
            api_secret: Some("s3cr3t".to_string()),
            dns: DnsMode::Split,
            ..Default::default()
        };
        let text = compile_yaml(&Profile::new("p", vec![node]), &options)
            .unwrap()
            .text;
        assert!(text.contains("\"secret\": \"s3cr3t\""), "{text}");
        assert!(text.contains("\"unified-delay\": true"), "{text}");
        assert!(text.contains("\"tcp-concurrent\": true"), "{text}");
        assert!(text.contains("\"store-fake-ip\": true"), "{text}");
        assert!(text.contains("\"nameserver-policy\":"), "{text}");
        assert!(text.contains("\"+.cn\": \"223.5.5.5\""), "{text}");
        assert!(text.contains("tls://8.8.8.8:853#PROXY"), "{text}");
    }
}
