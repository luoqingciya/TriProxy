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

//! TriProxy desktop shell.
//!
//! The GUI owns no business logic: it constructs a [`CoreManager`] and exposes
//! it over Tauri commands. Everything the window shows comes from the same core
//! crate the CLI uses.

pub mod backup;
pub mod commands;
pub mod deep_link;
pub mod tray;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use tauri::Emitter;
use triproxy_core::{
    AppSettings, AppliedProxy, ControllerClient, CoreManager, Layout, ProfileStore, RefreshStatus,
    SubscriptionClient, SubscriptionService, SystemProxyManager, TrafficSample,
};

/// Guards the exit path: cleanup is asynchronous, so the app has to be held open
/// once, then allowed through on the second exit request.
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);
/// Set on Windows when exiting solely to trigger an elevated UAC relaunch for TUN,
/// so `shutdown()` keeps `settings.tun = true` for the relaunched instance.
pub(crate) static PRESERVE_TUN_ON_EXIT: AtomicBool = AtomicBool::new(false);

const WINDOW_ASPECT_RATIO: f64 = 1200.0 / 750.0;
const MIN_LOGICAL_WIDTH: f64 = 960.0;
const MIN_LOGICAL_HEIGHT: f64 = 600.0;
#[cfg(target_os = "linux")]
const DEFAULT_LOGICAL_WIDTH: i32 = 1200;
#[cfg(target_os = "linux")]
const DEFAULT_LOGICAL_HEIGHT: i32 = 750;

pub const PROFILES_CHANGED_EVENT: &str = "triproxy-profiles-changed";
pub const TRAFFIC_EVENT: &str = "triproxy-traffic";
pub const STATUS_CHANGED_EVENT: &str = "triproxy-status-changed";
pub const LATENCY_SAMPLE_EVENT: &str = "triproxy-latency-sample";

/// Shared state handed to every command.
pub struct AppState {
    pub manager: Arc<CoreManager>,
    pub subscription_client: SubscriptionClient,
    pub controller: tokio::sync::RwLock<Option<(u16, Option<String>, ControllerClient)>>,
    pub latest_traffic: Arc<RwLock<Option<TrafficSample>>>,
    pub settings: RwLock<AppSettings>,
    pub system_proxy: RwLock<Option<AppliedProxy>>,
    pub window_visible: tokio::sync::watch::Sender<bool>,
    pub traffic_wake: Arc<tokio::sync::Notify>,
    pub compiled_with_rules: AtomicBool,
    #[cfg(not(target_os = "linux"))]
    pub last_window_size: std::sync::Mutex<Option<(u32, u32)>>,
    #[cfg(not(target_os = "linux"))]
    pub pending_aspect_size: std::sync::Mutex<Option<(u32, u32)>>,
    #[cfg(not(target_os = "linux"))]
    pub enforcing_aspect: AtomicBool,
}

impl AppState {
    pub fn cached_settings(&self) -> AppSettings {
        self.settings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn set_cached_settings(&self, settings: AppSettings) {
        *self.settings.write().unwrap_or_else(|e| e.into_inner()) = settings;
    }

    pub fn cached_system_proxy(&self) -> Option<AppliedProxy> {
        self.system_proxy
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn set_cached_system_proxy(&self, proxy: Option<AppliedProxy>) {
        *self.system_proxy.write().unwrap_or_else(|e| e.into_inner()) = proxy;
    }

    pub fn set_window_visible(&self, visible: bool) {
        let _ = self.window_visible.send_if_modified(|current| {
            if *current == visible {
                false
            } else {
                *current = visible;
                true
            }
        });
    }

    pub fn notify_traffic(&self) {
        self.traffic_wake.notify_one();
    }
}

fn build_context() -> tauri::Context {
    tauri::generate_context!()
}

pub fn run_tray_helper() {
    let mut context = build_context();
    context.config_mut().app.windows.clear();
    tray::run_helper_app(context);
}

pub fn run() {
    init_tracing();

    let layout = Layout::discover().expect("cannot resolve the application data directory");
    let manager = Arc::new(CoreManager::new(layout).expect("cannot initialise the core manager"));
    let subscription_client =
        SubscriptionClient::new().expect("cannot initialise the subscription client");
    let initial_settings = AppSettings::load(manager.layout());
    let initial_proxy = SystemProxyManager::new(manager.layout()).status();
    let latest_traffic = Arc::new(RwLock::new(None));
    let (window_visible_tx, window_visible_rx) = tokio::sync::watch::channel(true);
    let traffic_wake = Arc::new(tokio::sync::Notify::new());

    tauri::Builder::default()
        // Registered before anything else: it has to be the first thing that
        // runs in a second process, otherwise two copies would race for the
        // listen port before the second one hands over its arguments and exits.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            for arg in &argv {
                deep_link::handle(app, arg);
            }
            // A second launch means "show me the window", link or no link.
            tray::show_window(app);
        }))
        .plugin(tauri_plugin_deep_link::init())
        // File pickers for backup and restore. Rust-side only, so no JS
        // permission is involved.
        .plugin(tauri_plugin_dialog::init())
        // Self-update. The plugin is what makes an installed copy able to move
        // to a newer release without the user downloading an installer again.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Autostart. The OS owns the registration, so the toggle reads its state
        // back from the OS rather than from our settings file.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(AppState {
            manager: manager.clone(),
            subscription_client,
            controller: tokio::sync::RwLock::new(None),
            latest_traffic: latest_traffic.clone(),
            settings: RwLock::new(initial_settings),
            system_proxy: RwLock::new(initial_proxy),
            window_visible: window_visible_tx,
            traffic_wake: traffic_wake.clone(),
            compiled_with_rules: AtomicBool::new(false),
            #[cfg(not(target_os = "linux"))]
            last_window_size: std::sync::Mutex::new(None),
            #[cfg(not(target_os = "linux"))]
            pending_aspect_size: std::sync::Mutex::new(None),
            #[cfg(not(target_os = "linux"))]
            enforcing_aspect: AtomicBool::new(false),
        })
        .setup(move |app| {
            use tauri::Manager;

            // Windows and Linux hand a clicked link to us as an argument, so the
            // scheme has to be registered with the OS. macOS reads the bundle's
            // Info.plist instead and delivers the URL as an event, handled below.
            #[cfg(any(windows, target_os = "linux"))]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                if let Err(error) = app.deep_link().register_all() {
                    tracing::warn!(%error, "could not register the triproxy:// scheme");
                }
            }

            // Handle any triproxy:// URL passed on cold launch.
            for arg in std::env::args().skip(1) {
                deep_link::handle(app.handle(), &arg);
            }

            // A link clicked while the app is already running: macOS delivers an
            // Apple Event, Windows and Linux go through the single-instance
            // plugin above.
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        deep_link::handle(&handle, url.as_str());
                    }
                });
            }

            // Bundled cores do not sit beside the executable on every platform:
            // macOS keeps them in TriProxy.app/Contents/Resources/cores, and a
            // Linux .deb installs them under /usr/lib/triproxy/cores. The shell
            // knows the real path, the core crate cannot derive it, so it is
            // resolved here — before any command asks for a core.
            resolve_bundled_cores(app);

            // The tray must exist before the window can be closed, otherwise
            // hiding it would leave the user with no way back. A failure is
            // therefore non-fatal: the app simply behaves like a normal window.
            if let Err(error) = tray::install(app) {
                tracing::error!(%error, "could not create the tray icon");
            }

            #[cfg(target_os = "linux")]
            if let Some(main_win) = app.get_webview_window("main") {
                install_linux_window_geometry(&main_win);
                let delayed_handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    let dispatch_handle = delayed_handle.clone();
                    let _ = delayed_handle.run_on_main_thread(move || {
                        if let Some(win) = dispatch_handle.get_webview_window("main") {
                            use gtk::traits::GtkWindowExt;
                            if let Ok(gtk_win) = win.gtk_window() {
                                if !gtk_win.is_maximized() {
                                    set_linux_geometry_hints(&gtk_win, true);
                                }
                            }
                        }
                    });
                });
            }

            // Ensure SIGINT / SIGTERM also stop running cores, restore system proxy,
            // and clean up the TUN adapter before exiting.
            let signal_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                wait_for_termination_signal().await;
                if !SHUTTING_DOWN.swap(true, Ordering::SeqCst) {
                    shutdown(&signal_handle).await;
                    signal_handle.exit(0);
                }
            });

            // Adopt any leftover core, restore a stale system proxy snapshot,
            // refresh tray/UI status, and honor `auto_connect` without blocking
            // initial window creation.
            let startup_handle = app.handle().clone();
            let startup_manager = manager.clone();
            tauri::async_runtime::spawn(async move {
                match startup_manager.recover().await {
                    Ok(report) => {
                        if let Some(kind) = report.adopted {
                            tracing::info!(core = kind.as_str(), "adopted running core");
                        }
                    }
                    Err(error) => tracing::warn!(%error, "recovery failed"),
                }

                let has_running = startup_manager.has_running_core().await;
                let layout = startup_manager.layout().clone();
                let recovered_proxy = tokio::task::spawn_blocking(move || {
                    let proxy = SystemProxyManager::new(&layout);
                    if proxy.status().is_some() && !has_running {
                        if let Err(error) = proxy.recover() {
                            tracing::warn!(%error, "could not restore the system proxy");
                        }
                    }
                    proxy.status()
                })
                .await
                .ok()
                .flatten();

                {
                    let state = startup_handle.state::<AppState>();
                    state.set_cached_system_proxy(recovered_proxy);
                    if !has_running {
                        let mut current = state.cached_settings();
                        if current.tun && !current.auto_connect {
                            current.tun = false;
                            let to_save = current.clone();
                            let save_layout = startup_manager.layout().clone();
                            let _ = tokio::task::spawn_blocking(move || to_save.save(&save_layout))
                                .await;
                            state.set_cached_settings(current);
                        }
                    }
                    state.notify_traffic();
                }

                if tray::is_ready() {
                    commands::sync_tray(&startup_handle).await;
                }
                let _ = startup_handle.emit(STATUS_CHANGED_EVENT, ());

                maybe_auto_connect_async(&startup_handle).await;
            });

            // Subscriptions used to refresh only when the user asked. A profile
            // that quietly ages out is worse than one that never updates, so the
            // scheduler runs for as long as the app does — including while it
            // sits in the tray, which is now most of the time.
            let scheduler = app.state::<AppState>().manager.clone();
            let scheduler_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                refresh_subscriptions_forever(scheduler_handle, scheduler).await;
            });

            // Keep one persistent /traffic stream open while a controller-capable
            // core is running and the main window is visible.
            let traffic_handle = app.handle().clone();
            let traffic_manager = app.state::<AppState>().manager.clone();
            let traffic_slot = app.state::<AppState>().latest_traffic.clone();
            let traffic_wake = app.state::<AppState>().traffic_wake.clone();
            tauri::async_runtime::spawn(async move {
                stream_traffic_forever(
                    traffic_handle,
                    traffic_manager,
                    traffic_slot,
                    window_visible_rx,
                    traffic_wake,
                )
                .await;
            });

            Ok(())
        })
        // Closing the window hides it; the proxy is supposed to keep running.
        // Only an explicit quit (tray menu) or `close_to_tray = false` exits.
        .on_window_event(|window, event| {
            use tauri::Manager;
            match event {
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    let app = window.app_handle();
                    let close_to_tray = app.state::<AppState>().cached_settings().close_to_tray;
                    if close_to_tray && tray::is_ready() {
                        api.prevent_close();
                        let _ = window.hide();
                        app.state::<AppState>().set_window_visible(false);
                    }
                }
                tauri::WindowEvent::Focused(true) => {
                    window
                        .app_handle()
                        .state::<AppState>()
                        .set_window_visible(true);
                }
                #[cfg(not(target_os = "linux"))]
                tauri::WindowEvent::Resized(size) => {
                    enforce_window_aspect(window, *size);
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::status,
            commands::profiles,
            commands::active_nodes,
            commands::library_snapshot,
            commands::import_profile,
            commands::set_active_profile,
            commands::delete_profile,
            commands::refresh_profile,
            commands::settings,
            commands::save_settings,
            commands::validate_rules,
            commands::validate_rule_sets,
            commands::export_backup,
            commands::import_backup,
            commands::preview_selection,
            commands::start_core,
            commands::stop_core,
            commands::switch_core,
            commands::install_core,
            commands::check_core_update,
            commands::autostart_enabled,
            commands::set_autostart,
            commands::select_node,
            commands::set_favorite,
            commands::test_proxy_delay,
            commands::active_delay,
            commands::traffic,
            commands::connections,
            commands::close_connection,
            commands::test_latency,
            commands::recent_logs,
            commands::tun_status,
            commands::authorize_tun,
            commands::set_tun,
            commands::set_rule_mode,
            commands::test_node_delay,
            commands::system_proxy_status,
            commands::set_system_proxy,
            commands::proxy_groups,
            commands::select_group_proxy,
            commands::effective_rules,
            commands::check_outbound_ip,
        ])
        .build(build_context())
        .expect("error while running TriProxy")
        .run(|app, event| {
            // Cleanup is asynchronous, so the exit is held once and released
            // after it completes; the second request falls through the guard.
            if let tauri::RunEvent::ExitRequested { api, .. } = event {
                if SHUTTING_DOWN.swap(true, Ordering::SeqCst) {
                    return;
                }
                api.prevent_exit();
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    shutdown(&app).await;
                    app.exit(0);
                });
            }
        });
}

/// Refresh every subscription whose interval has elapsed.
///
/// The tick is one minute because `refresh_due` decides per profile: a longer
/// tick would make a one-hour subscription drift by however much the tick is.
/// The first tick is consumed without doing work so startup stays quiet.
async fn refresh_subscriptions_forever(app: tauri::AppHandle, manager: Arc<CoreManager>) {
    use tauri::Manager;

    let mut ticker = tokio::time::interval(Duration::from_secs(60));
    ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
    ticker.tick().await;

    loop {
        ticker.tick().await;

        let store = ProfileStore::new(manager.layout());
        let client = app.state::<AppState>().subscription_client.clone();
        let service = SubscriptionService::with_client(&store, client);

        match service.refresh_due().await {
            Ok(outcomes) if outcomes.is_empty() => {}
            Ok(outcomes) => {
                let updated = outcomes
                    .iter()
                    .filter(|outcome| matches!(outcome.status, RefreshStatus::Updated { .. }))
                    .count();
                let failed = outcomes
                    .iter()
                    .filter(|outcome| matches!(outcome.status, RefreshStatus::Failed { .. }))
                    .count();
                if updated > 0 {
                    let _ = app.emit(PROFILES_CHANGED_EVENT, ());
                }
                tracing::info!(
                    refreshed = outcomes.len(),
                    updated,
                    failed,
                    "subscriptions refreshed in the background"
                );
            }
            // One unreachable provider must not stop the scheduler: the next
            // tick retries it along with everything else that is due.
            Err(error) => tracing::warn!(%error, "background subscription refresh failed"),
        }
    }
}

/// Maintain a single `/traffic` stream while Mihomo or sing-box is active
/// and the main window is visible.
async fn stream_traffic_forever(
    app: tauri::AppHandle,
    manager: Arc<CoreManager>,
    slot: Arc<RwLock<Option<TrafficSample>>>,
    mut visible_rx: tokio::sync::watch::Receiver<bool>,
    traffic_wake: Arc<tokio::sync::Notify>,
) {
    let set_slot = |value: Option<TrafficSample>| {
        if let Ok(mut guard) = slot.write() {
            *guard = value;
        }
    };

    loop {
        if !*visible_rx.borrow_and_update() {
            set_slot(None);
            if visible_rx.wait_for(|&visible| visible).await.is_err() {
                return;
            }
            continue;
        }

        let active = manager.persisted_active().await;
        if !active.is_some_and(|kind| kind.has_controller()) {
            set_slot(None);
            tokio::select! {
                _ = traffic_wake.notified() => {}
                res = visible_rx.wait_for(|&visible| !visible) => {
                    if res.is_err() {
                        return;
                    }
                }
                _ = tokio::time::sleep(Duration::from_secs(5)) => {}
            }
            continue;
        }

        let Ok(client) = manager.controller_client() else {
            tokio::select! {
                _ = traffic_wake.notified() => {}
                _ = tokio::time::sleep(Duration::from_secs(2)) => {}
            }
            continue;
        };

        let stream_slot = slot.clone();
        let stream_app = app.clone();
        tokio::select! {
            _ = client.stream_traffic(move |sample| {
                if let Ok(mut guard) = stream_slot.write() {
                    *guard = Some(sample);
                }
                let _ = stream_app.emit(TRAFFIC_EVENT, sample);
            }) => {}
            res = visible_rx.wait_for(|&visible| !visible) => {
                if res.is_err() {
                    return;
                }
            }
            _ = traffic_wake.notified() => {}
        }

        set_slot(None);
        if *visible_rx.borrow() {
            tokio::select! {
                _ = traffic_wake.notified() => {}
                res = visible_rx.wait_for(|&visible| !visible) => {
                    if res.is_err() {
                        return;
                    }
                }
                _ = tokio::time::sleep(Duration::from_secs(1)) => {}
            }
        }
    }
}

/// Start a core on launch when the user asked for it.
///
/// Deliberately routed through the same command the UI uses: the TUN privilege
/// check, profile compilation and system-proxy handoff all live there, and an
/// auto-connect path that skipped them would start a core that behaves
/// differently from one the user started by hand.
async fn maybe_auto_connect_async(app: &tauri::AppHandle) {
    use tauri::Manager;

    let state = app.state::<AppState>();
    if !state.cached_settings().auto_connect {
        return;
    }

    let manager = state.manager.clone();
    if manager.has_running_core().await {
        return;
    }

    let layout = manager.layout().clone();
    let has_active = tokio::task::spawn_blocking(move || {
        ProfileStore::new(&layout)
            .active_id()
            .ok()
            .flatten()
            .is_some()
    })
    .await
    .unwrap_or(false);

    if !has_active {
        tracing::info!("auto-connect skipped: no active profile");
        return;
    }

    match commands::start_core(app.clone(), state, None).await {
        Ok(status) => tracing::info!(
            core = status.active_core.map(|kind| kind.as_str()).unwrap_or("-"),
            "auto-connected on launch"
        ),
        Err(error) => tracing::warn!(%error, "auto-connect failed"),
    }
}

async fn wait_for_termination_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut sigterm = signal(SignalKind::terminate()).ok();
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = async {
                if let Some(ref mut stream) = sigterm {
                    let _ = stream.recv().await;
                } else {
                    std::future::pending::<()>().await;
                }
            } => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

#[cfg(target_os = "linux")]
fn set_linux_geometry_hints(gtk_win: &gtk::ApplicationWindow, keep_aspect: bool) {
    use gtk::gdk;
    use gtk::traits::GtkWindowExt;

    let geometry = gdk::Geometry::new(
        MIN_LOGICAL_WIDTH as i32,
        MIN_LOGICAL_HEIGHT as i32,
        0,
        0,
        0,
        0,
        0,
        0,
        WINDOW_ASPECT_RATIO,
        WINDOW_ASPECT_RATIO,
        gdk::Gravity::Center,
    );
    let mask = if keep_aspect {
        gdk::WindowHints::MIN_SIZE | gdk::WindowHints::ASPECT
    } else {
        gdk::WindowHints::MIN_SIZE
    };
    let none: Option<&gtk::Window> = None;
    gtk_win.set_geometry_hints(none, Some(&geometry), mask);
}

#[cfg(target_os = "linux")]
fn install_linux_window_geometry(window: &tauri::WebviewWindow) {
    use std::cell::Cell;
    use std::rc::Rc;

    use gtk::gdk;
    use gtk::gdk::prelude::MonitorExt;
    use gtk::glib;
    use gtk::traits::{GtkWindowExt, WidgetExt};

    let Ok(gtk_win) = window.gtk_window() else {
        return;
    };

    gtk_win.set_default_size(DEFAULT_LOGICAL_WIDTH, DEFAULT_LOGICAL_HEIGHT);
    set_linux_geometry_hints(&gtk_win, true);

    let saved_normal_size = Rc::new(Cell::new((DEFAULT_LOGICAL_WIDTH, DEFAULT_LOGICAL_HEIGHT)));
    let was_maximized = Rc::new(Cell::new(false));
    let in_transition = Rc::new(Cell::new(false));

    let saved_for_cfg = saved_normal_size.clone();
    let was_max_for_cfg = was_maximized.clone();
    let in_transition_for_cfg = in_transition.clone();
    gtk_win.connect_configure_event(move |win, _event| {
        if !was_max_for_cfg.get() && !win.is_maximized() && !in_transition_for_cfg.get() {
            let (w, h) = win.size();
            let ratio_ok = h > 0 && (((w as f64) / (h as f64)) - WINDOW_ASPECT_RATIO).abs() <= 0.08;
            if w >= MIN_LOGICAL_WIDTH as i32 && h >= MIN_LOGICAL_HEIGHT as i32 && ratio_ok {
                // GNOME Wayland workarea excludes panels imperfectly relative to CSD
                // chrome, so leave generous headroom to avoid storing maximized bounds.
                let fits_comfortably = win
                    .window()
                    .and_then(|gdk_w| gdk_w.display().monitor_at_window(&gdk_w))
                    .map(|monitor| monitor.workarea())
                    .map_or(true, |wa| w < wa.width() - 96 && h < wa.height() - 120);
                if fits_comfortably {
                    saved_for_cfg.set((w, h));
                }
            }
        }
        false
    });

    let saved_for_state = saved_normal_size;
    let was_max_for_state = was_maximized;
    let in_transition_for_state = in_transition;
    gtk_win.connect_window_state_event(move |win, event| {
        let state = event.new_window_state();
        let is_max = state.contains(gdk::WindowState::MAXIMIZED)
            || state.contains(gdk::WindowState::FULLSCREEN);
        let prev_max = was_max_for_state.replace(is_max);

        if is_max && !prev_max {
            // Release GDK_HINT_ASPECT while maximized/fullscreen so GTK3/Mutter
            // unmaximizes cleanly back to the pre-maximize size on double-click.
            in_transition_for_state.set(true);
            set_linux_geometry_hints(win, false);
            let transition_done = in_transition_for_state.clone();
            glib::timeout_add_local_once(Duration::from_millis(150), move || {
                transition_done.set(false);
            });
        } else if !is_max && prev_max {
            in_transition_for_state.set(true);
            let (raw_w, raw_h) = saved_for_state.get();
            let (w, h) = if raw_w >= MIN_LOGICAL_WIDTH as i32 && raw_h >= MIN_LOGICAL_HEIGHT as i32
            {
                (raw_w, raw_h)
            } else {
                (DEFAULT_LOGICAL_WIDTH, DEFAULT_LOGICAL_HEIGHT)
            };

            set_linux_geometry_hints(win, false);
            win.set_default_size(w, h);
            win.resize(w, h);

            let win_mid = win.clone();
            glib::timeout_add_local_once(Duration::from_millis(80), move || {
                if !win_mid.is_maximized() {
                    win_mid.set_default_size(w, h);
                    win_mid.resize(w, h);
                }
            });

            let win_end = win.clone();
            let transition_done = in_transition_for_state.clone();
            glib::timeout_add_local_once(Duration::from_millis(240), move || {
                transition_done.set(false);
                if !win_end.is_maximized() {
                    let (cw, ch) = win_end.size();
                    if cw > w + 16 || ch > h + 16 {
                        win_end.set_default_size(w, h);
                        win_end.resize(w, h);
                    }
                    set_linux_geometry_hints(&win_end, true);
                }
            });
        }
        glib::Propagation::Proceed
    });
}

#[cfg(not(target_os = "linux"))]
struct AspectGuard<'a>(&'a AtomicBool);

#[cfg(not(target_os = "linux"))]
impl Drop for AspectGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[cfg(not(target_os = "linux"))]
fn enforce_window_aspect(window: &tauri::Window, size: tauri::PhysicalSize<u32>) {
    use tauri::Manager;

    if size.width == 0 || size.height == 0 {
        return;
    }
    if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
        return;
    }

    let state = window.app_handle().state::<AppState>();
    if state.enforcing_aspect.swap(true, Ordering::SeqCst) {
        return;
    }
    let _guard = AspectGuard(&state.enforcing_aspect);

    let matched_pending = state
        .pending_aspect_size
        .lock()
        .ok()
        .and_then(|mut guard| {
            if let Some((pw, ph)) = *guard {
                *guard = None;
                if size.width.abs_diff(pw) <= 4 && size.height.abs_diff(ph) <= 4 {
                    return Some(true);
                }
            }
            None
        })
        .unwrap_or(false);
    if matched_pending {
        if let Ok(mut guard) = state.last_window_size.lock() {
            *guard = Some((size.width, size.height));
        }
        return;
    }

    let Some(prev) = state.last_window_size.lock().ok().and_then(|guard| *guard) else {
        if let Ok(mut guard) = state.last_window_size.lock() {
            *guard = Some((size.width, size.height));
        }
        return;
    };

    let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
    let min_w = (MIN_LOGICAL_WIDTH * scale).round() as u32;
    let min_h = (MIN_LOGICAL_HEIGHT * scale).round() as u32;
    let expected_h = ((size.width as f64) / WINDOW_ASPECT_RATIO).round() as u32;

    if size.height.abs_diff(expected_h) <= 4 && size.width >= min_w && size.height >= min_h {
        if let Ok(mut guard) = state.last_window_size.lock() {
            *guard = Some((size.width, size.height));
        }
        return;
    }

    let (pw, ph) = prev;
    let width_driven = size.width.abs_diff(pw) >= size.height.abs_diff(ph);

    let (mut next_w, mut next_h) = if width_driven {
        let w = size.width.max(min_w);
        let h = ((w as f64) / WINDOW_ASPECT_RATIO).round() as u32;
        (w, h)
    } else {
        let h = size.height.max(min_h);
        let w = ((h as f64) * WINDOW_ASPECT_RATIO).round() as u32;
        (w, h)
    };

    if next_w < min_w {
        next_w = min_w;
        next_h = ((next_w as f64) / WINDOW_ASPECT_RATIO).round() as u32;
    }
    if next_h < min_h {
        next_h = min_h;
        next_w = ((next_h as f64) * WINDOW_ASPECT_RATIO).round() as u32;
    }

    if let Ok(Some(monitor)) = window.current_monitor() {
        let m_size = monitor.size();
        if m_size.width > min_w && m_size.height > min_h {
            if next_w > m_size.width {
                next_w = m_size.width;
                next_h = ((next_w as f64) / WINDOW_ASPECT_RATIO).round() as u32;
            }
            if next_h > m_size.height {
                next_h = m_size.height;
                next_w = ((next_h as f64) * WINDOW_ASPECT_RATIO).round() as u32;
            }
        }
    }

    if let Ok(mut guard) = state.last_window_size.lock() {
        *guard = Some((next_w, next_h));
    }
    if next_w != size.width || next_h != size.height {
        if let Ok(mut guard) = state.pending_aspect_size.lock() {
            *guard = Some((next_w, next_h));
        }
        let _ = window.set_size(tauri::PhysicalSize::new(next_w, next_h));
    }
}

/// Stop every core, restore the system proxy, and clean up the TUN interface before exit.
async fn shutdown<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    use tauri::Manager;

    tray::shutdown_helper();

    let state = app.state::<AppState>();
    let manager = state.manager.clone();

    match manager.stop().await {
        Ok(kinds) if !kinds.is_empty() => tracing::info!(cores = kinds.len(), "stopped on exit"),
        Ok(_) => {}
        Err(error) => tracing::warn!(%error, "could not stop the core on exit"),
    }

    let layout = manager.layout().clone();
    let disable_result =
        tokio::task::spawn_blocking(move || SystemProxyManager::new(&layout).disable()).await;
    state.set_cached_system_proxy(None);
    match disable_result {
        Ok(Ok(true)) => tracing::info!("system proxy restored on exit"),
        Ok(Ok(false)) => {}
        Ok(Err(error)) => tracing::warn!(%error, "could not restore the system proxy on exit"),
        Err(error) => tracing::warn!(%error, "system proxy restore task failed on exit"),
    }

    let _ = tokio::task::spawn_blocking(triproxy_core::cleanup_tun_interface).await;

    if !PRESERVE_TUN_ON_EXIT.load(Ordering::SeqCst) {
        let mut settings = state.cached_settings();
        if settings.tun {
            settings.tun = false;
            let to_save = settings.clone();
            let save_layout = manager.layout().clone();
            let _ = tokio::task::spawn_blocking(move || to_save.save(&save_layout)).await;
            state.set_cached_settings(settings);
        }
    }
}
fn init_tracing() {
    use tracing_subscriber::EnvFilter;
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("warn,triproxy_core=info,triproxy_app=info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

/// Point the core crate at the bundled cores.
///
/// Windows keeps them beside the executable (`<install>\cores`), macOS inside
/// the bundle (`Contents/Resources/cores`), and a Linux `.deb` under
/// `/usr/lib/triproxy/cores`. Only the shell knows which; the core crate cannot
/// derive it from `current_exe()` on the latter two.
fn resolve_bundled_cores<R: tauri::Runtime>(app: &tauri::App<R>) {
    use tauri::Manager;

    let mut candidates = Vec::new();

    if let Ok(resources) = app.path().resource_dir() {
        candidates.push(resources.join("cores"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("cores"));
        }
    }

    for candidate in candidates {
        if candidate.is_dir() {
            tracing::info!(dir = %candidate.display(), "using bundled cores");
            std::env::set_var("TRIPROXY_BUNDLED_CORES", &candidate);
            return;
        }
    }

    tracing::debug!("no bundled cores; the manager will fall back to PATH");
}
