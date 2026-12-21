//! Статика фронтенда: в релизе dist/ вшит в exe (rust-embed), в отладочной
//! сборке читается с диска, чтобы не пересобирать Rust после каждой
//! пересборки фронтенда. Здесь же общие заголовки безопасности.

use axum::extract::OriginalUri;
use axum::http::{header, HeaderValue, Method, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

/// CSP повторяет окно приложения; connect-src расширен на WebSocket
/// (сокет событий и на ws://, и на wss:// за HTTPS).
const CONTENT_SECURITY_POLICY: &str = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:";

#[cfg(not(debug_assertions))]
mod embedded {
    use rust_embed::RustEmbed;

    #[derive(RustEmbed)]
    #[folder = "../dist/"]
    pub struct Assets;
}

/// Содержимое файла dist по относительному пути.
fn read_asset(path: &str) -> Option<Vec<u8>> {
    #[cfg(debug_assertions)]
    {
        if path.contains('\0') {
            return None;
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist");
        std::fs::read(root.join(path)).ok()
    }
    #[cfg(not(debug_assertions))]
    {
        embedded::Assets::get(path).map(|file| file.data.into_owned())
    }
}

/// Отдача файла из dist; корень и пути без расширения ведут на index.html.
pub async fn serve(OriginalUri(uri): OriginalUri, method: Method) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return (StatusCode::METHOD_NOT_ALLOWED, "Метод не поддерживается").into_response();
    }
    let raw = uri.path().trim_start_matches('/');
    let relative = if raw.is_empty() { "index.html" } else { raw };
    let safe = relative
        .split('/')
        .all(|part| !part.is_empty() && part != "." && part != ".." && !part.contains('\\'));
    let bytes = if safe { read_asset(relative) } else { None };
    let (body, name) = match bytes {
        Some(bytes) => (bytes, relative),
        None if !relative.contains('.') => match read_asset("index.html") {
            Some(bytes) => (bytes, "index.html"),
            None => return not_found(),
        },
        None => return not_found(),
    };
    let cache = if name == "index.html" {
        "no-cache"
    } else {
        // Хэшированные ассеты Vite неизменны, index.html - точка входа.
        "public, max-age=3600"
    };
    let mut response = body.into_response();
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(content_type_for(name)));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    response
}

fn not_found() -> Response {
    (StatusCode::NOT_FOUND, "Файл не найден").into_response()
}

fn content_type_for(path: &str) -> &'static str {
    let extension = path
        .rsplit('.')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    match extension.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "wasm" => "application/wasm",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "ico" => "image/x-icon",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "webmanifest" => "application/manifest+json",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// Заголовки безопасности для всех ответов сервера. COOP/COEP обязательны:
/// без cross-origin isolation не запустится многопоточный tinyasr.
pub async fn security_headers(request: axum::extract::Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(CONTENT_SECURITY_POLICY),
    );
    headers.insert(
        "cross-origin-opener-policy",
        HeaderValue::from_static("same-origin"),
    );
    headers.insert(
        "cross-origin-embedder-policy",
        HeaderValue::from_static("require-corp"),
    );
    headers.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    response
}
