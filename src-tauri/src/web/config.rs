//! Конфигурация веб-доступа: порт, HTTPS, код доступа и сессии входа.
//! Хранится в app_data/web.json, чтобы телефон не просил код после
//! перезапуска приложения.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

pub const DEFAULT_PORT: u16 = 4280;
pub const MIN_PORT: u16 = 1024;
pub const COOKIE_NAME: &str = "onto_session";
/// Длина кода доступа и сессий входа в байтах (32 байта = 64 hex-символа).
const SECRET_BYTES: usize = 32;

fn default_port() -> u16 {
    DEFAULT_PORT
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_port")]
    pub port: u16,
    #[serde(default)]
    pub https: bool,
    /// Код доступа для входа с других устройств (hex).
    #[serde(default)]
    pub token: String,
    /// Выданные cookie-сессии входа; перевыпуск кода очищает список.
    #[serde(default)]
    pub sessions: Vec<String>,
    /// IP, для которых выпущен текущий сертификат: при смене сети
    /// самоподписанный сертификат перевыпускается с новыми SAN.
    #[serde(default)]
    pub tls_ips: Vec<String>,
}

impl Default for WebConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            port: DEFAULT_PORT,
            https: false,
            token: random_hex(SECRET_BYTES).unwrap_or_default(),
            sessions: Vec::new(),
            tls_ips: Vec::new(),
        }
    }
}

impl WebConfig {
    /// Читает конфиг с диска; битый файл и пустой код доступа заменяются
    /// значениями по умолчанию, чтобы доступ не остался без пароля.
    pub fn load(path: &Path) -> Self {
        let mut config: WebConfig = std::fs::read_to_string(path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        if !is_valid_token(&config.token) {
            config.token = random_hex(SECRET_BYTES).unwrap_or_default();
        }
        if config.port < MIN_PORT {
            config.port = DEFAULT_PORT;
        }
        config
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let text = serde_json::to_string_pretty(self).map_err(|error| error.to_string())?;
        // Атомарная запись: обрыв не оставит битый конфиг с потерянным кодом.
        let temp_path = path.with_extension("json.part");
        std::fs::write(&temp_path, text).map_err(|error| error.to_string())?;
        std::fs::rename(&temp_path, path).map_err(|error| error.to_string())
    }
}

/// Случайные байты из ОС в нижнем hex.
pub fn random_hex(bytes: usize) -> Result<String, String> {
    let mut buffer = vec![0u8; bytes];
    getrandom::fill(&mut buffer)
        .map_err(|error| format!("Нет доступа к генератору случайных чисел: {error}"))?;
    Ok(buffer.iter().map(|byte| format!("{byte:02x}")).collect())
}

/// Код доступа достаточной длины и только из hex-символов.
pub fn is_valid_token(token: &str) -> bool {
    token.len() >= SECRET_BYTES * 2 && token.chars().all(|symbol| symbol.is_ascii_hexdigit())
}

/// Сравнение секретов за постоянное время: посимвольный выход по первому
/// различию выдавал бы префикс кода по времени ответа.
pub fn constant_time_eq(left: &str, right: &str) -> bool {
    let left_bytes = left.as_bytes();
    let right_bytes = right.as_bytes();
    if left_bytes.len() != right_bytes.len() {
        return false;
    }
    left_bytes
        .iter()
        .zip(right_bytes)
        .fold(0u8, |acc, (left_byte, right_byte)| acc | (left_byte ^ right_byte))
        == 0
}

/// Общий доступ к конфигу для окна настроек и запущенного веб-сервера:
/// оба читают код доступа и сессии из одного места.
pub struct SharedWebConfig {
    path: PathBuf,
    inner: Mutex<WebConfig>,
}

impl SharedWebConfig {
    pub fn load(path: PathBuf) -> Self {
        let config = WebConfig::load(&path);
        Self { path, inner: Mutex::new(config) }
    }

    pub fn snapshot(&self) -> WebConfig {
        self.inner.lock().unwrap().clone()
    }

    /// Меняет конфиг и сохраняет на диск; при ошибке записи память не
    /// меняется, чтобы она не разошлась с файлом.
    pub fn modify(&self, change: impl FnOnce(&mut WebConfig)) -> Result<WebConfig, String> {
        let mut guard = self.inner.lock().unwrap();
        let mut updated = guard.clone();
        change(&mut updated);
        updated.save(&self.path)?;
        *guard = updated.clone();
        Ok(updated)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn constant_time_eq_matches_only_identical_values() {
        assert!(constant_time_eq("abc123", "abc123"));
        assert!(!constant_time_eq("abc123", "abc124"));
        assert!(!constant_time_eq("abc", "abc123"));
    }

    #[test]
    fn load_replaces_missing_token_and_bad_port() {
        let dir = std::env::temp_dir().join(format!("onto-webcfg-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("web.json");
        std::fs::write(&path, r#"{"enabled":true,"port":80,"token":""}"#).unwrap();
        let config = WebConfig::load(&path);
        assert!(config.enabled);
        assert_eq!(config.port, DEFAULT_PORT);
        assert!(is_valid_token(&config.token));
        std::fs::write(&path, "not json").unwrap();
        assert!(!WebConfig::load(&path).enabled);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
