//! Вход с других устройств: обмен кода доступа на HttpOnly-cookie и проверка
//! сессии на каждом защищенном запросе.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::extract::{Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use super::config::{constant_time_eq, random_hex, SharedWebConfig, COOKIE_NAME};
use super::{json_error, WebState};

/// Год жизни cookie входа: телефон не должен переспрашивать код каждый раз.
const SESSION_MAX_AGE_SECS: u64 = 365 * 24 * 60 * 60;
/// Не больше стольких неудачных попыток за окно: перебор кода бесполезен,
/// но и случайно опечатавшийся пользователь не блокируется навсегда.
const LOGIN_FAILURE_LIMIT: usize = 10;
const LOGIN_FAILURE_WINDOW: Duration = Duration::from_secs(60);

/// Ограничитель подбора кода доступа по времени.
#[derive(Default)]
pub struct LoginThrottle {
    failures: Mutex<VecDeque<Instant>>,
}

impl LoginThrottle {
    fn allowed(&self) -> bool {
        let mut failures = self.failures.lock().unwrap();
        let now = Instant::now();
        while failures
            .front()
            .is_some_and(|at| now.duration_since(*at) > LOGIN_FAILURE_WINDOW)
        {
            failures.pop_front();
        }
        failures.len() < LOGIN_FAILURE_LIMIT
    }

    fn record_failure(&self) {
        self.failures.lock().unwrap().push_back(Instant::now());
    }

    fn reset(&self) {
        self.failures.lock().unwrap().clear();
    }
}

/// Значение cookie-сессии из заголовков запроса.
fn session_cookie(headers: &HeaderMap) -> Option<String> {
    let header_value = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in header_value.split(';') {
        let Some((name, value)) = part.trim().split_once('=') else {
            continue;
        };
        if name == COOKIE_NAME && !value.is_empty() {
            return Some(value.to_string());
        }
    }
    None
}

/// Cookie действительна: ее id есть среди выданных сессий входа.
pub fn is_authenticated(config: &SharedWebConfig, headers: &HeaderMap) -> bool {
    let Some(cookie) = session_cookie(headers) else {
        return false;
    };
    config
        .snapshot()
        .sessions
        .iter()
        .any(|session| constant_time_eq(session, &cookie))
}

fn session_set_cookie(session: &str, secure: bool) -> String {
    let mut cookie = format!(
        "{COOKIE_NAME}={session}; Path=/; HttpOnly; SameSite=Strict; Max-Age={SESSION_MAX_AGE_SECS}"
    );
    if secure {
        cookie.push_str("; Secure");
    }
    cookie
}

/// Браузер шлет Origin на мутирующие запросы: чужой сайт не должен
/// пользоваться cookie даже при ослабленных правилах SameSite. Не-браузерные
/// клиенты Origin не шлют - их не отсекаем, доступ им дает только cookie.
fn origin_matches_host(headers: &HeaderMap) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|value| value.to_str().ok()) else {
        return true;
    };
    let authority = origin.split_once("://").map(|(_, rest)| rest).unwrap_or(origin);
    [header::HOST.as_str(), "x-forwarded-host"]
        .iter()
        .filter_map(|name| headers.get(*name).and_then(|value| value.to_str().ok()))
        .any(|host| authority.eq_ignore_ascii_case(host))
}

/// Middleware защищенных маршрутов: без валидной cookie отвечаем 401,
/// мутации с чужого Origin отбиваем 403.
pub async fn require_auth(State(state): State<WebState>, request: Request, next: Next) -> Response {
    if !is_authenticated(&state.config, request.headers()) {
        return json_error(StatusCode::UNAUTHORIZED, "Требуется вход");
    }
    if request.method() != Method::GET && !origin_matches_host(request.headers()) {
        return json_error(StatusCode::FORBIDDEN, "Запрос с чужого источника");
    }
    next.run(request).await
}

/// Состояние входа для стартовой проверки фронтенда.
pub async fn status(State(state): State<WebState>, headers: HeaderMap) -> Json<Value> {
    Json(json!({ "authenticated": is_authenticated(&state.config, &headers) }))
}

#[derive(Deserialize)]
pub struct LoginRequest {
    token: String,
}

/// Обмен кода доступа на cookie-сессию (код приходит из QR или с клавиатуры).
pub async fn login(State(state): State<WebState>, Json(request): Json<LoginRequest>) -> Response {
    if !state.throttle.allowed() {
        return json_error(
            StatusCode::TOO_MANY_REQUESTS,
            "Слишком много попыток входа, подождите минуту",
        );
    }
    let snapshot = state.config.snapshot();
    if !constant_time_eq(request.token.trim(), &snapshot.token) {
        state.throttle.record_failure();
        return json_error(StatusCode::UNAUTHORIZED, "Неверный код доступа");
    }
    state.throttle.reset();
    let session = match random_hex(32) {
        Ok(session) => session,
        Err(error) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, &error),
    };
    if let Err(error) = state
        .config
        .modify(|config| config.sessions.push(session.clone()))
    {
        return json_error(StatusCode::INTERNAL_SERVER_ERROR, &error);
    }
    // Флаг Secure ставим только на собственном TLS-листенере: за прокси
    // (Tailscale serve) до нас доходит http, и браузер отверг бы cookie.
    let mut response = Json(json!({ "authenticated": true })).into_response();
    if let Ok(value) = HeaderValue::from_str(&session_set_cookie(&session, state.tls)) {
        response.headers_mut().insert(header::SET_COOKIE, value);
    }
    response
}

/// Выход: сессия снимается с сервера, cookie удаляется из браузера.
pub async fn logout(State(state): State<WebState>, headers: HeaderMap) -> Response {
    if let Some(cookie) = session_cookie(&headers) {
        let _ = state
            .config
            .modify(|config| config.sessions.retain(|session| session != &cookie));
    }
    let mut response = Json(json!({ "ok": true })).into_response();
    let expired = format!("{COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    if let Ok(value) = HeaderValue::from_str(&expired) {
        response.headers_mut().insert(header::SET_COOKIE, value);
    }
    response
}
