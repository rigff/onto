//! GET /api/models/<name>: байты голосовой модели tinyasr или Silero VAD
//! для браузера. Имя проверяет model_download по белому списку, так что
//! выйти за каталог моделей нельзя.

use std::sync::Arc;

use axum::extract::{Path, State};
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};

use super::{json_error, WebState};
use crate::model_download;

pub async fn handle(State(state): State<WebState>, Path(name): Path<String>) -> Response {
    match model_download::read_model_bytes(Arc::clone(&state.ctx), name).await {
        Ok(bytes) => {
            let mut response = bytes.into_response();
            let headers = response.headers_mut();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/octet-stream"),
            );
            // Модель меняется редко: час кэша на устройстве экономит 40 МБ
            // при перезагрузке страницы телефона.
            headers.insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, max-age=3600"),
            );
            response
        }
        Err(error) => json_error(StatusCode::NOT_FOUND, &error),
    }
}
