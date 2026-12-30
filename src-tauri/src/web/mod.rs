//! Веб-доступ к Onto: встроенный HTTP/WebSocket-сервер в процессе окна.
//! Окно приложения работает через IPC, браузеры других устройств (телефон,
//! другой компьютер) - через этот сервер: те же команды ядра (web/rpc.rs),
//! те же процессы claude и те же события сессий.

pub mod assets;
pub mod auth;
pub mod config;
pub mod events;
pub mod models;
pub mod quick;
pub mod rpc;
pub mod tls;

use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;

use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{middleware, Json, Router};
use serde::Serialize;
use tauri::State as TauriState;
use tokio::sync::Mutex as AsyncMutex;

use crate::context::AppContext;
use config::{random_hex, SharedWebConfig, WebConfig, MIN_PORT};
use events::WsClients;

/// Состояние одного запущенного сервера: его клон получает роутер axum.
#[derive(Clone)]
pub struct WebState {
    pub ctx: Arc<AppContext>,
    pub config: Arc<SharedWebConfig>,
    pub ws_clients: Arc<WsClients>,
    pub throttle: Arc<auth::LoginThrottle>,
    /// Сервер слушает TLS: cookie входа получает флаг Secure.
    pub tls: bool,
}

struct RunningServer {
    shutdown: Option<tokio::sync::oneshot::Sender<()>>,
    task: tokio::task::JoinHandle<()>,
}

#[derive(Default)]
struct RuntimeState {
    server: Option<RunningServer>,
    /// Последняя ошибка запуска (занятый порт и подобное) для настроек.
    error: Option<String>,
}

/// Состояние веб-доступа для окна настроек.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WebAccessInfo {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub https: bool,
    /// Код доступа для входа с других устройств.
    pub token: String,
    /// Адреса для подключения (схема, IP машины, порт).
    pub urls: Vec<String>,
    /// QR-код ссылки с кодом доступа (SVG) для быстрого входа с телефона.
    pub qr_svg: Option<String>,
    pub error: Option<String>,
}

/// Владелец встроенного веб-сервера: управляется из окна настроек,
/// запускается при старте, если веб-доступ был включен.
pub struct WebAccess {
    ctx: Arc<AppContext>,
    config: Arc<SharedWebConfig>,
    /// Подключенные веб-клиенты: живут дольше одного запуска сервера,
    /// чтобы рассылка рабочего пространства не зависела от перезапусков.
    ws_clients: Arc<WsClients>,
    runtime: AsyncMutex<RuntimeState>,
}

impl WebAccess {
    pub fn new(ctx: Arc<AppContext>) -> Self {
        let config_path = ctx.data_dir.join("web.json");
        let ws_clients = Arc::new(WsClients::default());
        ctx.workspace
            .subscribe(Arc::new(events::WsWorkspaceSink::new(Arc::clone(&ws_clients))));
        ctx.titles
            .subscribe(Arc::new(events::WsSessionTitlesSink::new(Arc::clone(&ws_clients))));
        ctx.autonomy
            .subscribe(Arc::new(events::WsAutonomySink::new(Arc::clone(&ws_clients))));
        Self {
            config: Arc::new(SharedWebConfig::load(config_path)),
            ws_clients,
            ctx,
            runtime: AsyncMutex::new(RuntimeState::default()),
        }
    }

    /// Поднимает сервер при старте приложения, если доступ был включен.
    pub async fn start_if_enabled(&self) {
        let snapshot = self.config.snapshot();
        if snapshot.enabled {
            let _ = self.apply(true, snapshot.port, snapshot.https).await;
        }
    }

    /// Применяет настройки доступа: сохраняет конфиг и перезапускает сервер.
    /// Ошибка запуска (занятый порт, сертификат) не отменяет сохранение:
    /// она возвращается в info.error и видна в настройках.
    pub async fn apply(&self, enabled: bool, port: u16, https: bool) -> Result<WebAccessInfo, String> {
        if port < MIN_PORT {
            return Err(format!("Порт должен быть от {MIN_PORT} до 65535"));
        }
        let updated = self.config.modify(|config| {
            config.enabled = enabled;
            config.port = port;
            config.https = https;
        })?;
        let mut runtime = self.runtime.lock().await;
        stop_server(&mut runtime).await;
        runtime.error = None;
        if updated.enabled {
            if let Err(error) = self.start_server(&mut runtime, &updated).await {
                runtime.error = Some(error);
            }
        }
        drop(runtime);
        Ok(self.info().await)
    }

    /// Выпускает новый код доступа: все доверенные устройства разлогиниваются.
    pub async fn regenerate_token(&self) -> Result<WebAccessInfo, String> {
        let token = random_hex(32)?;
        self.config.modify(|config| {
            config.token = token;
            config.sessions.clear();
        })?;
        // Запущенный сервер читает код из общего конфига: перезапуск не нужен.
        Ok(self.info().await)
    }

    pub async fn info(&self) -> WebAccessInfo {
        let config = self.config.snapshot();
        let runtime = self.runtime.lock().await;
        let running = runtime.server.is_some();
        let scheme = if config.https { "https" } else { "http" };
        let urls: Vec<String> = if running {
            local_ipv4_addresses()
                .into_iter()
                .map(|ip| format!("{scheme}://{ip}:{}", config.port))
                .collect()
        } else {
            Vec::new()
        };
        let qr_svg = urls
            .first()
            .and_then(|url| build_qr_svg(&format!("{url}#token={}", config.token)));
        WebAccessInfo {
            enabled: config.enabled,
            running,
            port: config.port,
            https: config.https,
            token: config.token,
            urls,
            qr_svg,
            error: runtime.error.clone(),
        }
    }

    async fn start_server(&self, runtime: &mut RuntimeState, config: &WebConfig) -> Result<(), String> {
        let bind_addr = SocketAddr::from(([0, 0, 0, 0], config.port));
        let tcp = std::net::TcpListener::bind(bind_addr)
            .map_err(|error| format!("Не удалось занять порт {}: {error}", config.port))?;
        tcp.set_nonblocking(true).map_err(|error| error.to_string())?;
        let listener = tokio::net::TcpListener::from_std(tcp).map_err(|error| error.to_string())?;
        let app = self.router(config.https);
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel::<()>();
        let task = if config.https {
            let addresses = local_ipv4_addresses().iter().map(ToString::to_string).collect::<Vec<_>>();
            let (acceptor, tls_ips) = tls::prepare(&self.ctx.data_dir, config, &addresses)?;
            if tls_ips != config.tls_ips {
                let _ = self.config.modify(|saved| saved.tls_ips = tls_ips);
            }
            let listener = tls::TlsListener::new(listener, acceptor);
            tokio::spawn(async move {
                let _ = axum::serve(listener, app.into_make_service_with_connect_info::<events::PeerAddr>())
                    .with_graceful_shutdown(async move {
                        let _ = shutdown_rx.await;
                    })
                    .await;
            })
        } else {
            tokio::spawn(async move {
                let _ = axum::serve(listener, app.into_make_service_with_connect_info::<events::PeerAddr>())
                    .with_graceful_shutdown(async move {
                        let _ = shutdown_rx.await;
                    })
                    .await;
            })
        };
        runtime.server = Some(RunningServer {
            shutdown: Some(shutdown_tx),
            task,
        });
        Ok(())
    }

    fn router(&self, tls: bool) -> Router {
        let state = WebState {
            ctx: Arc::clone(&self.ctx),
            config: Arc::clone(&self.config),
            ws_clients: Arc::clone(&self.ws_clients),
            throttle: Arc::new(auth::LoginThrottle::default()),
            tls,
        };
        let protected = Router::new()
            .route("/api/command/{name}", post(rpc::handle))
            .route("/api/models/{name}", get(models::handle))
            .route("/api/ws", get(events::handle))
            .route_layer(middleware::from_fn_with_state(state.clone(), auth::require_auth));
        Router::new()
            .route("/api/auth/status", get(auth::status))
            .route("/api/auth/login", post(auth::login))
            .route("/api/auth/logout", post(auth::logout))
            // Одноразовые кнопки из пуша: пропуск - случайный id действия.
            .route("/api/quick/{id}", post(quick::handle))
            .merge(protected)
            .fallback(get(assets::serve))
            .layer(middleware::from_fn(assets::security_headers))
            .with_state(state)
    }
}

async fn stop_server(runtime: &mut RuntimeState) {
    if let Some(mut server) = runtime.server.take() {
        if let Some(shutdown) = server.shutdown.take() {
            let _ = shutdown.send(());
        }
        let _ = server.task.await;
    }
}

/// IPv4-адреса машины в локальной сети (без loopback): по ним сервер
/// находят телефон и другие устройства.
pub fn local_ipv4_addresses() -> Vec<Ipv4Addr> {
    let mut addresses: Vec<Ipv4Addr> = if_addrs::get_if_addrs()
        .map(|interfaces| {
            interfaces
                .into_iter()
                .filter_map(|interface| match interface.addr {
                    if_addrs::IfAddr::V4(v4)
                        if !v4.ip.is_loopback() && !v4.ip.is_link_local() && !v4.ip.is_unspecified() =>
                    {
                        Some(v4.ip)
                    }
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default();
    addresses.sort_by_key(|address| (address_priority(address), *address));
    addresses.dedup();
    addresses
}

/// Приоритет адресов: первым в списке идет самый вероятный адрес домашней
/// сети (он же в QR-коде), а 172.16/12 в конце: такие адреса чаще у
/// виртуальных адаптеров WSL, Hyper-V и VirtualBox.
fn address_priority(address: &Ipv4Addr) -> u8 {
    let octets = address.octets();
    match (octets[0], octets[1]) {
        (192, 168) => 0,
        (10, _) => 1,
        (172, 16..=31) => 3,
        _ => 2,
    }
}

/// SVG QR-кода со ссылкой входа; None, если ссылка не кодируется.
fn build_qr_svg(link: &str) -> Option<String> {
    let code = qrcode::QrCode::new(link.as_bytes()).ok()?;
    Some(
        code.render::<qrcode::render::svg::Color>()
            .min_dimensions(220, 220)
            .quiet_zone(true)
            .build(),
    )
}

/// Единый формат ошибок API: { "error": "..." }.
pub(crate) fn json_error(status: StatusCode, message: &str) -> Response {
    (status, Json(serde_json::json!({ "error": message }))).into_response()
}

/// Текущее состояние веб-доступа для окна настроек.
#[tauri::command]
pub async fn web_access_info(web: TauriState<'_, Arc<WebAccess>>) -> Result<WebAccessInfo, String> {
    Ok(web.info().await)
}

/// Включает, выключает или перенастраивает веб-доступ.
#[tauri::command]
pub async fn set_web_access(
    web: TauriState<'_, Arc<WebAccess>>,
    enabled: bool,
    port: u16,
    https: bool,
) -> Result<WebAccessInfo, String> {
    web.apply(enabled, port, https).await
}

/// Выпускает новый код доступа и завершает все веб-сессии.
#[tauri::command]
pub async fn regenerate_web_token(web: TauriState<'_, Arc<WebAccess>>) -> Result<WebAccessInfo, String> {
    web.regenerate_token().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefers_home_lan_over_virtual_adapters() {
        let mut addresses = vec![
            Ipv4Addr::new(172, 17, 240, 1),
            Ipv4Addr::new(10, 0, 0, 5),
            Ipv4Addr::new(192, 168, 0, 196),
        ];
        addresses.sort_by_key(|address| (address_priority(address), *address));
        assert_eq!(addresses[0], Ipv4Addr::new(192, 168, 0, 196));
        assert_eq!(addresses[2], Ipv4Addr::new(172, 17, 240, 1));
    }
}
