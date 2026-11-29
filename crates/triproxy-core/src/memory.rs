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

//! Resident memory of a running process.
//!
//! **What the number means.** It is the resident set size: the pages currently
//! mapped into physical RAM, which is the figure Task Manager and Activity
//! Monitor show for a process. It is not the virtual size — on macOS that is
//! routinely hundreds of gigabytes for every process, and quoting it would make
//! a healthy core look like a catastrophe.
//!
//! **Why it is not cached.** A proxy core's footprint moves with the number of
//! live connections and the size of the rule data it loaded; a cached number
//! would keep reporting the value from the moment the core started. Reading one
//! process is a single `OpenProcess` + `GetProcessMemoryInfo` on Windows and one
//! `/proc/<pid>/statm` read on Linux, which is cheap enough to do on every status
//! poll (every two seconds) without a cache to invalidate.
//!
//! Platform differences are handled by `sysinfo` rather than by hand-written
//! `#[cfg]` branches: the macOS path (`proc_pidinfo`) has a struct layout that
//! cannot be verified on the platforms this project is developed on, and a
//! wrong offset would produce a plausible-looking wrong number — the worst
//! possible failure for a statistic.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{LazyLock, Mutex};

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

static SYSTEM: LazyLock<Mutex<System>> = LazyLock::new(|| Mutex::new(System::new()));

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MemorySample {
    /// RSS of the main process (`root_pid`).
    pub main_bytes: Option<u64>,
    /// Sum of RSS of all descendant processes of `root_pid` (WebView/UI helpers),
    /// excluding any PID in `extra_pids` and their subtrees.
    pub webview_bytes: Option<u64>,
    /// RSS for each requested PID in `extra_pids` (e.g. proxy cores).
    pub extra_bytes: HashMap<u32, u64>,
}

/// Resident memory of `pid` in bytes, or `None` when the process is gone or the
/// platform refused the query.
///
/// `None` is a legitimate answer: a core that exited between the status poll and
/// this call has no memory figure, and inventing a zero would make the UI claim
/// the process is alive and using nothing.
pub fn resident_bytes(pid: u32) -> Option<u64> {
    resident_bytes_batch(&[pid]).remove(&pid)
}

/// Resident memory for a batch of PIDs in a single `sysinfo` refresh pass.
pub fn resident_bytes_batch(pids: &[u32]) -> HashMap<u32, u64> {
    if pids.is_empty() {
        return HashMap::new();
    }
    let sys_pids: Vec<Pid> = pids.iter().copied().map(Pid::from_u32).collect();
    let mut system = SYSTEM.lock().unwrap_or_else(|e| e.into_inner());
    // Refresh only memory for the requested PIDs without enumerating OS threads
    // (`without_tasks()`): on Linux `sysinfo` defaults `tasks` to `true`, which
    // exposes every kernel thread as a separate entry reporting full process RSS.
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&sys_pids),
        true,
        ProcessRefreshKind::nothing().with_memory().without_tasks(),
    );
    let mut out = HashMap::with_capacity(pids.len());
    for &pid in pids {
        if let Some(process) = system.process(Pid::from_u32(pid)) {
            out.insert(pid, process.memory());
        }
    }
    out
}

/// Sample resident memory of `root_pid`, its WebView/helper descendant tree,
/// and any independent `extra_pids` (such as proxy cores) in a single pass.
pub fn sample_memory_tree(root_pid: u32, extra_pids: &[u32]) -> MemorySample {
    let mut system = SYSTEM.lock().unwrap_or_else(|e| e.into_inner());
    // Exclude Linux OS threads (`without_tasks()`) so descendant summation does
    // not multiply full process RSS across every thread in the process tree.
    system.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing().with_memory().without_tasks(),
    );

    let root = Pid::from_u32(root_pid);
    let main_bytes = system.process(root).map(|process| process.memory());

    let mut extra_bytes = HashMap::with_capacity(extra_pids.len());
    let mut excluded = HashSet::with_capacity(extra_pids.len());
    for &pid in extra_pids {
        let sys_pid = Pid::from_u32(pid);
        excluded.insert(sys_pid);
        if let Some(process) = system.process(sys_pid) {
            extra_bytes.insert(pid, process.memory());
        }
    }

    let entries: Vec<(u32, Option<u32>, u64)> = system
        .processes()
        .iter()
        .filter(|(_, process)| process.thread_kind().is_none())
        .map(|(pid, process)| {
            (
                pid.as_u32(),
                process.parent().map(Pid::as_u32),
                process.memory(),
            )
        })
        .collect();
    drop(system);

    let excluded_u32: HashSet<u32> = excluded.iter().map(|pid| pid.as_u32()).collect();
    let webview_bytes = sum_descendant_memory(&entries, root_pid, &excluded_u32);

    MemorySample {
        main_bytes,
        webview_bytes,
        extra_bytes,
    }
}

fn sum_descendant_memory(
    entries: &[(u32, Option<u32>, u64)],
    root_pid: u32,
    excluded: &HashSet<u32>,
) -> Option<u64> {
    let mut children: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut mem_by_pid: HashMap<u32, u64> = HashMap::with_capacity(entries.len());

    for &(pid, parent, mem) in entries {
        mem_by_pid.insert(pid, mem);
        if let Some(parent_pid) = parent {
            children.entry(parent_pid).or_default().push(pid);
        }
    }

    let mut queue = VecDeque::new();
    let mut visited = HashSet::new();
    visited.insert(root_pid);
    if let Some(direct) = children.get(&root_pid) {
        for &child in direct {
            if !excluded.contains(&child) && visited.insert(child) {
                queue.push_back(child);
            }
        }
    }

    let mut sum = 0u64;
    let mut descendant_count = 0usize;
    while let Some(pid) = queue.pop_front() {
        if let Some(&mem) = mem_by_pid.get(&pid) {
            sum = sum.saturating_add(mem);
            descendant_count += 1;
        }
        if let Some(next_children) = children.get(&pid) {
            for &child in next_children {
                if !excluded.contains(&child) && visited.insert(child) {
                    queue.push_back(child);
                }
            }
        }
    }

    (descendant_count > 0).then_some(sum)
}

/// Process executable/name for `pid`, used to guard against PID reuse on adopt/kill.
pub fn process_name(pid: u32) -> Option<String> {
    let sys_pid = Pid::from_u32(pid);
    let mut system = SYSTEM.lock().unwrap_or_else(|e| e.into_inner());
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&[sys_pid]),
        true,
        ProcessRefreshKind::nothing().without_tasks(),
    );
    system
        .process(sys_pid)
        .map(|process| process.name().to_string_lossy().into_owned())
}

/// Resident memory of the calling process.
pub fn self_resident_bytes() -> Option<u64> {
    resident_bytes(std::process::id())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_a_plausible_figure_for_this_process() {
        let bytes = self_resident_bytes().expect("the test process exists");
        // A test binary is at least a few hundred kilobytes; anything smaller
        // means the unit is wrong (KiB read as bytes, or a bitfield).
        assert!(bytes > 128 * 1024, "suspiciously small: {bytes} bytes");
        assert!(
            bytes < 64 * 1024 * 1024 * 1024,
            "suspiciously large: {bytes}"
        );
    }

    #[test]
    fn a_dead_process_reports_nothing() {
        // `u32::MAX` is not a valid PID on any platform this ships for. The
        // contract that matters is `None`, not `Some(0)`: a zero would render
        // as a live process using no memory.
        assert_eq!(resident_bytes(u32::MAX), None);
    }

    #[test]
    fn sample_memory_tree_reports_self_memory() {
        let sample = sample_memory_tree(std::process::id(), &[]);
        let bytes = sample.main_bytes.expect("current test process exists");
        assert!(bytes > 128 * 1024, "suspiciously small: {bytes} bytes");
    }

    #[test]
    fn sample_memory_tree_does_not_multiply_by_threads() {
        // Spawn background threads so `/proc/<pid>/task` has multiple TIDs on Linux.
        let (tx, rx) = std::sync::mpsc::channel::<()>();
        let rx = std::sync::Arc::new(std::sync::Mutex::new(rx));
        let mut handles = Vec::new();
        for _ in 0..4 {
            let rx_clone = rx.clone();
            handles.push(std::thread::spawn(move || {
                let _ = rx_clone.lock().ok().and_then(|g| g.recv().ok());
            }));
        }

        let sample = sample_memory_tree(std::process::id(), &[]);
        let main_bytes = sample.main_bytes.expect("current test process exists");
        if let Some(descendant_bytes) = sample.webview_bytes {
            // Even if the test harness spawns a subprocess, Linux kernel threads
            // of the current process must never be counted as child processes.
            assert!(
                descendant_bytes < main_bytes.saturating_mul(2),
                "descendant memory {descendant_bytes} looks multiplied vs main {main_bytes}"
            );
        }

        drop(tx);
        for handle in handles {
            let _ = handle.join();
        }
    }

    #[test]
    fn descendant_sum_includes_webview_helpers_and_excludes_core_subtrees() {
        let entries = vec![
            (100, Some(1), 50_000_000),    // app main
            (101, Some(100), 120_000_000), // WebKitWebProcess
            (102, Some(101), 30_000_000),  // WebKitNetworkProcess grandchild
            (200, Some(100), 80_000_000),  // managed proxy core (must be excluded)
            (201, Some(200), 10_000_000),  // child of proxy core (must be excluded)
            (999, Some(1), 40_000_000),    // unrelated system process
        ];
        let excluded = HashSet::from([200]);
        assert_eq!(
            sum_descendant_memory(&entries, 100, &excluded),
            Some(150_000_000)
        );
        assert_eq!(sum_descendant_memory(&entries, 999, &excluded), None);
    }
}
