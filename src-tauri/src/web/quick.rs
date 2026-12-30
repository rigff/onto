//! Быстрые ответы из пуша (B15): кнопки «Разрешить» и «Отклонить» в
//! уведомлении на телефоне звонят сюда по одноразовой ссылке. Маршрут без
//! cookie: пропуск - сам случайный id действия, он сгорает после первого
//! нажатия и не раскрывает код доступа.

use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{Html, IntoResponse, Response};

use super::WebState;

fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

/// Страница для телефона после нажатия кнопки в уведомлении.
pub async fn handle(State(state): State<WebState>, Path(id): Path<String>) -> Response {
    let now = now_millis();
    let Some(action) = state.ctx.quick_actions.consume(&id, now) else {
        return page(StatusCode::GONE, "Кнопка устарела: запрос уже обработан или время вышло.");
    };
    match state
        .ctx
        .manager
        .answer_permission(&action.session_id, action.allow, Some(&action.request_id))
    {
        Ok(()) => page(
            StatusCode::OK,
            if action.allow {
                "Разрешено. Можно закрыть вкладку."
            } else {
                "Отклонено. Можно закрыть вкладку."
            },
        ),
        Err(_) => page(
            StatusCode::CONFLICT,
            "Запрос уже неактуален: сессия его обработала или процесс завершился.",
        ),
    }
}

fn page(status: StatusCode, message: &str) -> Response {
    let html = format!(
        "<!doctype html><html lang=\"ru\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><title>Onto</title></head><body style=\"font-family: system-ui, sans-serif; padding: 24px; font-size: 18px;\">{message}</body></html>"
    );
    (status, Html(html)).into_response()
}
