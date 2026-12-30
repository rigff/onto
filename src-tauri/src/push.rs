//! Пуши на телефон через ntfy (B4): хост шлет короткое уведомление о
//! событиях, требующих человека, на адрес ntfy из настроек. По умолчанию
//! выключено: без явной настройки наружу ничего не уходит, адрес и тема
//! задаются пользователем (свой сервер или публичный ntfy).

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::quick_actions::QuickActions;

const PUSH_FILE: &str = "push.json";
const PUSH_TIMEOUT_SECS: u64 = 10;
const MAX_TITLE_CHARS: usize = 120;
const MAX_MESSAGE_CHARS: usize = 600;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushConfig {
    #[serde(default)]
    pub enabled: bool,
    /// Базовый адрес ntfy (свой сервер или https://ntfy.sh); пусто - не настроено.
    #[serde(default)]
    pub url: String,
    /// Тема (topic), на которую подписан телефон.
    #[serde(default)]
    pub topic: String,
    /// Вопросы и разрешения из ленты.
    #[serde(default = "default_true")]
    pub on_attention: bool,
    /// Пауза и завершение автопилота.
    #[serde(default = "default_true")]
    pub on_autopilot: bool,
    /// Упавшие фоновые задачи.
    #[serde(default = "default_true")]
    pub on_background_failed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_sent_at: Option<i64>,
}

fn default_true() -> bool {
    true
}

impl Default for PushConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            url: String::new(),
            topic: String::new(),
            on_attention: true,
            on_autopilot: true,
            on_background_failed: true,
            last_error: None,
            last_sent_at: None,
        }
    }
}

/// Событие для пуша: вид (attention | autopilot | background-failed), заголовок и текст.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PushEvent {
    pub kind: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub message: String,
    /// Запрос разрешения этой сессии (B15): пуш получает кнопки
    /// «Разрешить» и «Отклонить» на телефон.
    #[serde(default)]
    pub permission_session_id: Option<String>,
    /// id запроса разрешения: кнопка отвечает только на него, а не на
    /// следующий запрос той же сессии.
    #[serde(default)]
    pub permission_request_id: Option<String>,
    /// Клик по пушу открывает веб-приложение (веб-доступ включен).
    #[serde(skip)]
    pub click_url: Option<String>,
    /// Кнопки быстрого ответа ntfy: заполняются на хосте, не из окна.
    #[serde(skip)]
    pub actions: Vec<PushAction>,
}

/// Кнопка HTTP-действия ntfy: телефон сам позовет URL при нажатии.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PushAction {
    pub action: &'static str,
    pub label: String,
    pub url: String,
    pub method: &'static str,
    /// Погасить уведомление после нажатия.
    pub clear: bool,
}

pub struct PushManager {
    path: PathBuf,
    config: Mutex<PushConfig>,
}

impl PushManager {
    pub fn new(data_dir: &Path) -> Self {
        let path = data_dir.join(PUSH_FILE);
        let config = std::fs::read_to_string(&path)
            .ok()
            .and_then(|text| serde_json::from_str::<PushConfig>(&text).ok())
            .unwrap_or_default();
        Self {
            path,
            config: Mutex::new(config),
        }
    }

    pub fn snapshot(&self) -> PushConfig {
        self.config.lock().unwrap().clone()
    }

    /// Новая конфигурация из настроек: чистка адреса и темы, сохранение на диск.
    pub fn update(&self, config: PushConfig) -> Result<PushConfig, String> {
        let cleaned = sanitize_config(config)?;
        let mut current = self.config.lock().unwrap();
        let mut next = cleaned;
        // Журнал отправок сохраняем: по нему настройки показывают статус.
        next.last_error = current.last_error.clone();
        next.last_sent_at = current.last_sent_at;
        *current = next.clone();
        save(&self.path, &current);
        Ok(next)
    }

    /// Куда слать событие такого вида; None - пуши выключены или вид отключен.
    pub fn target_for(&self, kind: &str) -> Option<(String, String)> {
        let config = self.config.lock().unwrap();
        if !config.enabled {
            return None;
        }
        let allowed = match kind {
            "attention" => config.on_attention,
            "autopilot" => config.on_autopilot,
            "background-failed" => config.on_background_failed,
            _ => false,
        };
        if !allowed {
            return None;
        }
        delivery_target(&config)
    }

    fn record_outcome(&self, outcome: Result<(), String>) {
        let mut config = self.config.lock().unwrap();
        match outcome {
            Ok(()) => {
                config.last_error = None;
                config.last_sent_at = Some(now_millis());
            }
            Err(error) => config.last_error = Some(error),
        }
        save(&self.path, &config);
    }
}

fn sanitize_config(mut config: PushConfig) -> Result<PushConfig, String> {
    config.url = config.url.trim().trim_end_matches('/').to_string();
    config.topic = config.topic.trim().to_string();
    if !config.url.is_empty() {
        validate_url(&config.url)?;
    }
    if !config.topic.is_empty() {
        validate_topic(&config.topic)?;
    }
    config.last_error = None;
    Ok(config)
}

fn validate_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("Адрес ntfy должен начинаться с http:// или https://".to_string());
    }
    if url.chars().any(char::is_whitespace) {
        return Err("В адресе ntfy не должно быть пробелов".to_string());
    }
    Ok(())
}

fn validate_topic(topic: &str) -> Result<(), String> {
    if topic.len() > 64 || !topic.chars().all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '-' || symbol == '_') {
        return Err("Тема ntfy: латинские буквы, цифры, - и _, до 64 символов".to_string());
    }
    Ok(())
}

fn delivery_target(config: &PushConfig) -> Option<(String, String)> {
    if config.url.is_empty() || config.topic.is_empty() {
        return None;
    }
    Some((config.url.clone(), config.topic.clone()))
}

fn save(path: &Path, config: &PushConfig) {
    if let Ok(text) = serde_json::to_string_pretty(config) {
        let temp = path.with_extension("json.part");
        if std::fs::write(&temp, text).is_ok() {
            let _ = std::fs::rename(&temp, path);
        }
    }
}

/// Тело JSON-публикации ntfy: POST на базовый адрес с темой в теле.
fn build_body(topic: &str, event: &PushEvent) -> serde_json::Value {
    let mut body = serde_json::json!({
        "topic": topic,
        "title": truncate_chars(&event.title, MAX_TITLE_CHARS),
        "message": truncate_chars(&event.message, MAX_MESSAGE_CHARS),
        "priority": 3,
    });
    if let Some(click) = &event.click_url {
        body["click"] = serde_json::Value::String(click.clone());
    }
    if !event.actions.is_empty() {
        body["actions"] = serde_json::json!(event.actions);
    }
    body
}

/// Адрес встроенного веб-сервера для телефона: только при включенном
/// веб-доступе и известном сетевом адресе машины.
pub fn web_base_url(data_dir: &Path) -> Option<String> {
    let config = crate::web::config::WebConfig::load(&data_dir.join("web.json"));
    if !config.enabled {
        return None;
    }
    let address = crate::web::local_ipv4_addresses().into_iter().next()?;
    let scheme = if config.https { "https" } else { "http" };
    Some(format!("{scheme}://{address}:{}", config.port))
}

/// Наполняет пуш действиями для телефона: клик открывает веб-приложение,
/// а запрос разрешения получает одноразовые кнопки «Разрешить»/«Отклонить».
pub fn attach_quick_actions(event: &mut PushEvent, base_url: Option<&str>, actions: &QuickActions) {
    let Some(base) = base_url
        .map(str::trim)
        .map(|base| base.trim_end_matches('/'))
        .filter(|base| base.starts_with("http://") || base.starts_with("https://"))
    else {
        return;
    };
    event.click_url = Some(base.to_string());
    let Some(session_id) = event.permission_session_id.take() else {
        return;
    };
    // Кнопка привязана к конкретному запросу: без его id старое уведомление
    // могло бы разрешить уже следующий запрос сессии, поэтому кнопок не будет.
    let request_id = event.permission_request_id.take().unwrap_or_default();
    let valid_session = !session_id.is_empty()
        && session_id
            .chars()
            .all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '-');
    if !valid_session || request_id.trim().is_empty() {
        return;
    }
    let now = now_millis();
    let allow = actions.mint(&session_id, &request_id, true, now);
    let deny = actions.mint(&session_id, &request_id, false, now);
    event.actions = vec![
        PushAction {
            action: "http",
            label: "Разрешить".to_string(),
            url: format!("{base}/api/quick/{allow}"),
            method: "POST",
            clear: true,
        },
        PushAction {
            action: "http",
            label: "Отклонить".to_string(),
            url: format!("{base}/api/quick/{deny}"),
            method: "POST",
            clear: true,
        },
    ];
}

/// Отправляет событие, если оно включено в настройках; true - ушло.
pub async fn send_event(manager: &PushManager, event: PushEvent) -> Result<bool, String> {
    let Some((url, topic)) = manager.target_for(&event.kind) else {
        return Ok(false);
    };
    match post_ntfy(&url, &topic, &event).await {
        Ok(()) => {
            manager.record_outcome(Ok(()));
            Ok(true)
        }
        Err(error) => {
            let human = format!("Не удалось отправить пуш: {error}");
            manager.record_outcome(Err(human.clone()));
            Err(human)
        }
    }
}

/// Тестовый пуш: проверяет адрес и тему даже при выключенном тумблере.
pub async fn send_test(manager: &PushManager) -> Result<(), String> {
    let (url, topic) = {
        let config = manager.snapshot();
        delivery_target(&config).ok_or_else(|| "Укажите адрес ntfy и тему для пуша".to_string())?
    };
    let event = PushEvent {
        kind: "test".to_string(),
        title: "Onto: тестовый пуш".to_string(),
        message: "Тестовое уведомление с компьютера дошло до телефона.".to_string(),
        ..PushEvent::default()
    };
    match post_ntfy(&url, &topic, &event).await {
        Ok(()) => {
            manager.record_outcome(Ok(()));
            Ok(())
        }
        Err(error) => {
            let human = format!("Не удалось отправить пуш: {error}");
            manager.record_outcome(Err(human.clone()));
            Err(human)
        }
    }
}

async fn post_ntfy(url: &str, topic: &str, event: &PushEvent) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(PUSH_TIMEOUT_SECS))
        .build()
        .map_err(|_| "не удалось подготовить запрос".to_string())?;
    let body = serde_json::to_string(&build_body(topic, event))
        .map_err(|_| "не удалось собрать тело пуша".to_string())?;
    let response = client
        .post(url)
        .header("Content-Type", "application/json")
        .body(body)
        .send()
        .await
        .map_err(|_| "сервер ntfy недоступен: проверьте адрес и сеть".to_string())?;
    if !response.status().is_success() {
        return Err(format!(
            "ntfy ответил кодом {}: проверьте адрес и тему",
            response.status().as_u16()
        ));
    }
    Ok(())
}

fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    let mut result: String = text.chars().take(limit.saturating_sub(1)).collect();
    result.push('…');
    result
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| i64::try_from(duration.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn temp_manager(name: &str) -> (PushManager, PathBuf) {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("onto-push-{name}-{}-{unique}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        (PushManager::new(&dir), dir)
    }

    #[test]
    fn config_validates_and_persists() {
        let (manager, dir) = temp_manager("config");
        let mut config = PushConfig::default();
        config.url = "ftp://bad".into();
        assert!(manager.update(config).is_err());
        let bad_topic = PushConfig {
            url: "https://ntfy.example".into(),
            topic: "тема с пробелом".into(),
            ..PushConfig::default()
        };
        assert!(manager.update(bad_topic).is_err());
        let good = manager
            .update(PushConfig {
                enabled: true,
                url: "  https://ntfy.example/  ".into(),
                topic: "onto-home".into(),
                ..PushConfig::default()
            })
            .unwrap();
        assert_eq!(good.url, "https://ntfy.example");
        assert_eq!(good.topic, "onto-home");
        let reopened = PushManager::new(&dir);
        assert!(reopened.snapshot().enabled);
        assert_eq!(reopened.snapshot().topic, "onto-home");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn target_respects_enabled_and_kind_switches() {
        let (manager, dir) = temp_manager("target");
        manager
            .update(PushConfig {
                enabled: false,
                url: "https://ntfy.example".into(),
                topic: "onto".into(),
                ..PushConfig::default()
            })
            .unwrap();
        assert!(manager.target_for("attention").is_none());
        manager
            .update(PushConfig {
                enabled: true,
                url: "https://ntfy.example".into(),
                topic: "onto".into(),
                on_attention: true,
                on_autopilot: false,
                on_background_failed: true,
                ..PushConfig::default()
            })
            .unwrap();
        assert_eq!(
            manager.target_for("attention"),
            Some(("https://ntfy.example".to_string(), "onto".to_string()))
        );
        assert!(manager.target_for("autopilot").is_none());
        assert!(manager.target_for("unknown").is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn body_truncates_long_text() {
        let event = PushEvent {
            kind: "attention".into(),
            title: "т".repeat(200),
            message: "м".repeat(900),
            ..PushEvent::default()
        };
        let body = build_body("onto", &event);
        assert_eq!(body["topic"], "onto");
        assert_eq!(body["title"].as_str().unwrap().chars().count(), MAX_TITLE_CHARS);
        assert_eq!(body["message"].as_str().unwrap().chars().count(), MAX_MESSAGE_CHARS);
    }

    #[test]
    fn send_event_posts_json_to_local_ntfy() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut buffer = [0u8; 8192];
            let size = stream.read(&mut buffer).unwrap_or(0);
            let request = String::from_utf8_lossy(&buffer[..size]).to_string();
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
            request
        });
        let (manager, dir) = temp_manager("send");
        manager
            .update(PushConfig {
                enabled: true,
                url: format!("http://{address}"),
                topic: "onto-test".into(),
                ..PushConfig::default()
            })
            .unwrap();
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let sent = runtime
            .block_on(send_event(
                &manager,
                PushEvent {
                    kind: "attention".into(),
                    title: "Нужно разрешение".into(),
                    message: "Сессия: npm run typecheck".into(),
                    ..PushEvent::default()
                },
            ))
            .unwrap();
        assert!(sent);
        let request = server.join().unwrap();
        assert!(request.starts_with("POST / "), "{request}");
        assert!(request.contains("\"topic\":\"onto-test\""), "{request}");
        assert!(request.contains("Нужно разрешение"), "{request}");
        assert!(manager.snapshot().last_sent_at.is_some());
        assert!(manager.snapshot().last_error.is_none());
        // Отключенный вид не шлет.
        manager
            .update(PushConfig {
                enabled: false,
                url: format!("http://{address}"),
                topic: "onto-test".into(),
                ..PushConfig::default()
            })
            .unwrap();
        assert!(!runtime.block_on(send_event(&manager, PushEvent { kind: "attention".into(), title: "x".into(), message: "y".into(), ..PushEvent::default() })).unwrap());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn quick_actions_add_buttons_and_click_for_permission_pushes() {
        let actions = QuickActions::new();
        let mut event = PushEvent {
            kind: "attention".into(),
            title: "Нужно разрешение".into(),
            message: "Сессия: npm run typecheck".into(),
            permission_session_id: Some("s-1".into()),
            permission_request_id: Some("req-1".into()),
            ..PushEvent::default()
        };
        // Без веб-доступа кнопок нет.
        attach_quick_actions(&mut event, None, &actions);
        assert!(event.actions.is_empty() && event.click_url.is_none());
        attach_quick_actions(&mut event, Some("http://192.168.1.5:4280/"), &actions);
        assert_eq!(event.click_url.as_deref(), Some("http://192.168.1.5:4280"));
        assert_eq!(event.actions.len(), 2);
        assert_eq!(event.actions[0].label, "Разрешить");
        assert_eq!(event.actions[1].label, "Отклонить");
        assert_eq!(event.actions[0].action, "http");
        assert_eq!(event.actions[0].method, "POST");
        assert!(event.actions[0].clear);
        let allow_url = event.actions[0].url.strip_prefix("http://192.168.1.5:4280/api/quick/").unwrap();
        let deny_url = event.actions[1].url.strip_prefix("http://192.168.1.5:4280/api/quick/").unwrap();
        let now = now_millis();
        let allow_action = actions.consume(allow_url, now).unwrap();
        assert!(allow_action.allow);
        assert_eq!(allow_action.request_id, "req-1");
        assert!(!actions.consume(deny_url, now).unwrap().allow);
        let body = build_body("onto", &event);
        assert_eq!(body["click"], "http://192.168.1.5:4280");
        assert_eq!(body["actions"][0]["label"], "Разрешить");
        assert_eq!(body["actions"][1]["action"], "http");
        assert_eq!(body["actions"][1]["method"], "POST");
        // Обычный пуш без запроса разрешения получает только клик.
        let mut plain = PushEvent { kind: "autopilot".into(), title: "t".into(), message: "m".into(), ..PushEvent::default() };
        attach_quick_actions(&mut plain, Some("http://192.168.1.5:4280"), &actions);
        assert!(plain.actions.is_empty());
        assert_eq!(plain.click_url.as_deref(), Some("http://192.168.1.5:4280"));
        // Сломанный id сессии кнопок не делает.
        let mut bad = PushEvent { kind: "attention".into(), permission_session_id: Some("bad/id".into()), permission_request_id: Some("req-1".into()), ..PushEvent::default() };
        attach_quick_actions(&mut bad, Some("http://192.168.1.5:4280"), &actions);
        assert!(bad.actions.is_empty());
        // Без id запроса разрешения кнопок тоже нет: старый пуш не должен
        // отвечать за следующий запрос сессии.
        let mut no_request = PushEvent { kind: "attention".into(), permission_session_id: Some("s-1".into()), ..PushEvent::default() };
        attach_quick_actions(&mut no_request, Some("http://192.168.1.5:4280"), &actions);
        assert!(no_request.actions.is_empty());
    }
}
