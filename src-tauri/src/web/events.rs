//! WebSocket-канал событий сессий: одно соединение на вкладку браузера.
//! События идут от сервера к клиенту; подписка на сессии привязывается к
//! id вкладки, который фронтенд передает в каждом запросе команд.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::connect_info::Connected;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::serve::IncomingStream;
use futures_util::{SinkExt, StreamExt};
use serde::Deserialize;
use tokio::sync::mpsc;

use super::WebState;
use crate::autonomy::{AutonomySink, AutonomyState};
use crate::claude::session_process::SessionEventSink;
use crate::models::SessionEvent;
use crate::session_titles::{SessionTitleChange, SessionTitlesSink};
use crate::workspace::{WorkspaceSink, WorkspaceTab};

/// Как часто шлем ping: оборванный соединение спящего телефона не должно
/// выглядеть живым вечно.
const PING_INTERVAL: Duration = Duration::from_secs(30);

struct WsClient {
    connection: u64,
    sender: mpsc::UnboundedSender<String>,
}

/// Подключенные WebSocket-клиенты по id вкладки браузера.
#[derive(Default)]
pub struct WsClients {
    next_connection: AtomicU64,
    clients: Mutex<HashMap<String, WsClient>>,
}

impl WsClients {
    /// Регистрирует соединение; возвращает номер соединения и приемник
    /// очереди исходящих сообщений.
    pub fn register(&self, client_id: String) -> (u64, mpsc::UnboundedReceiver<String>) {
        let (sender, receiver) = mpsc::unbounded_channel();
        let connection = self.next_connection.fetch_add(1, Ordering::Relaxed) + 1;
        self.clients
            .lock()
            .unwrap()
            .insert(client_id, WsClient { connection, sender });
        (connection, receiver)
    }

    /// Снимает соединение, если оно все еще текущее для клиента (новое
    /// соединение могло переподключиться раньше закрытия старого).
    /// true - соединение было текущим, клиента надо отписать от сессий.
    pub fn unregister(&self, client_id: &str, connection: u64) -> bool {
        let mut clients = self.clients.lock().unwrap();
        if clients
            .get(client_id)
            .is_some_and(|client| client.connection == connection)
        {
            clients.remove(client_id);
            return true;
        }
        false
    }

    /// Подписчик сессий для соединения клиента; None - клиент не в сети.
    pub fn sink(&self, client_id: &str) -> Option<Arc<WsEventSink>> {
        let sender = self.clients.lock().unwrap().get(client_id)?.sender.clone();
        Some(Arc::new(WsEventSink { sender }))
    }

    /// Рассылает общее сообщение всем подключенным вкладкам браузеров.
    pub fn broadcast_json(&self, message: &str) {
        let clients = self.clients.lock().unwrap();
        for client in clients.values() {
            let _ = client.sender.send(message.to_string());
        }
    }
}

/// Слушатель рабочего пространства: шлет изменения вкладок в веб-сокеты.
pub struct WsWorkspaceSink {
    clients: Arc<WsClients>,
}

impl WsWorkspaceSink {
    pub fn new(clients: Arc<WsClients>) -> Self {
        Self { clients }
    }
}

impl WorkspaceSink for WsWorkspaceSink {
    fn tabs_changed(&self, tabs: &[WorkspaceTab]) {
        if let Ok(message) = serde_json::to_string(&serde_json::json!({ "workspace": tabs })) {
            self.clients.broadcast_json(&message);
        }
    }
}

/// Слушатель общих имен сессий: шлет изменения в веб-сокеты.
pub struct WsSessionTitlesSink {
    clients: Arc<WsClients>,
}

impl WsSessionTitlesSink {
    pub fn new(clients: Arc<WsClients>) -> Self {
        Self { clients }
    }
}

impl SessionTitlesSink for WsSessionTitlesSink {
    fn titles_changed(&self, change: &SessionTitleChange) {
        if let Ok(message) = serde_json::to_string(&serde_json::json!({ "sessionTitle": change })) {
            self.clients.broadcast_json(&message);
        }
    }
}

/// Слушатель автопилота: шлет изменения его состояния в веб-сокеты.
pub struct WsAutonomySink {
    clients: Arc<WsClients>,
}

impl WsAutonomySink {
    pub fn new(clients: Arc<WsClients>) -> Self {
        Self { clients }
    }
}

impl AutonomySink for WsAutonomySink {
    fn state_changed(&self, states: &[AutonomyState]) {
        if let Ok(message) = serde_json::to_string(&serde_json::json!({ "autonomy": states })) {
            self.clients.broadcast_json(&message);
        }
    }
}

/// Подписчик сессии, отправляющий события в WebSocket-соединение клиента.
pub struct WsEventSink {
    sender: mpsc::UnboundedSender<String>,
}

impl SessionEventSink for WsEventSink {
    fn send(&self, event: SessionEvent) -> bool {
        match serde_json::to_string(&event) {
            Ok(json) => self.sender.send(json).is_ok(),
            Err(_) => true,
        }
    }
}

/// Идентификатор подписчика в шине сессии для веб-клиента.
pub fn ws_subscriber_id(client_id: &str) -> String {
    format!("ws:{client_id}")
}

/// Адрес TCP-соединения для ConnectInfo. Свой тип нужен, чтобы axum умел
/// достать адрес и из обычного листенера, и из TLS-обертки.
#[derive(Debug, Clone, Copy)]
pub struct PeerAddr(pub SocketAddr);

impl Connected<IncomingStream<'_, tokio::net::TcpListener>> for PeerAddr {
    fn connect_info(stream: IncomingStream<'_, tokio::net::TcpListener>) -> Self {
        Self(*stream.remote_addr())
    }
}

impl Connected<IncomingStream<'_, super::tls::TlsListener>> for PeerAddr {
    fn connect_info(stream: IncomingStream<'_, super::tls::TlsListener>) -> Self {
        Self(*stream.remote_addr())
    }
}

/// Идентификатор вкладки браузера: буквы, цифры и дефис (UUID или hex).
pub fn is_valid_client_id(client_id: &str) -> bool {
    (8..=64).contains(&client_id.len())
        && client_id
            .chars()
            .all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '-')
}

#[derive(Deserialize)]
pub struct WsQuery {
    client: String,
}

/// Апгрейд до WebSocket с идентификатором вкладки в query.
pub async fn handle(
    State(state): State<WebState>,
    Query(query): Query<WsQuery>,
    ConnectInfo(PeerAddr(peer)): ConnectInfo<PeerAddr>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !is_valid_client_id(&query.client) {
        return (StatusCode::BAD_REQUEST, "Некорректный идентификатор клиента").into_response();
    }
    let ip = client_ip(&headers, peer);
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .to_string();
    upgrade.on_upgrade(move |socket| serve_socket(socket, state, query.client, ip, user_agent))
}

/// Адрес клиента: за прокси (Tailscale serve) реальный адрес в X-Forwarded-For.
fn client_ip(headers: &HeaderMap, peer: SocketAddr) -> String {
    headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|list| list.split(',').next())
        .map(str::trim)
        .filter(|ip| !ip.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| peer.ip().to_string())
}

async fn serve_socket(socket: WebSocket, state: WebState, client_id: String, ip: String, user_agent: String) {
    let (connection, mut outgoing) = state.ws_clients.register(client_id.clone());
    // Хост видит подключившихся: кто, откуда и с какого браузера.
    state.ctx.remote_clients.connect(&client_id, ip, user_agent);
    let (mut sink, mut stream) = socket.split();
    let mut ping = tokio::time::interval(PING_INTERVAL);
    loop {
        tokio::select! {
            message = outgoing.recv() => {
                let Some(text) = message else { break };
                if sink.send(Message::Text(text.into())).await.is_err() {
                    break;
                }
            }
            incoming = stream.next() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
            _ = ping.tick() => {
                if sink.send(Message::Ping(Default::default())).await.is_err() {
                    break;
                }
            }
        }
    }
    // Отписываем клиента от сессий, только если это соединение все еще
    // текущее: иначе переподключение успело подписаться заново.
    if state.ws_clients.unregister(&client_id, connection) {
        state.ctx.remote_clients.disconnect(&client_id);
        state.ctx.manager.detach_client(&ws_subscriber_id(&client_id));
    }
}
