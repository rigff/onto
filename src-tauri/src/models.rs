use serde::{Deserialize, Serialize};

/// Краткая сводка сессии для списков в интерфейсе.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMeta {
    pub id: String,
    pub cwd: String,
    pub title: String,
    pub last_updated_ms: i64,
}

/// Прикрепленное к сообщению изображение: base64 без префикса data URL.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageAttachment {
    pub media_type: String,
    pub data: String,
}

/// Откуда пришло сообщение пользователя: удаленный веб-клиент (адрес и
/// браузер). У сообщений из локального окна происхождения нет.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MessageOrigin {
    pub ip: String,
    pub user_agent: String,
}

/// Цифры сжатия контекста из system-события compact_boundary.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompactStats {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pre_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
}

/// Один отображаемый элемент истории сессии.
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HistoryItem {
    User {
        text: String,
        /// Изображения сообщения как data URL для <img> во фронтенде.
        images: Vec<String>,
        /// Удаленный клиент, отправивший сообщение; None - локальное окно.
        #[serde(skip_serializing_if = "Option::is_none")]
        origin: Option<MessageOrigin>,
        /// uuid строки транскрипта: живое эхо по нему узнает уже загруженное
        /// сообщение и не показывает его вторым пузырем.
        #[serde(skip_serializing_if = "Option::is_none")]
        uuid: Option<String>,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
    Assistant {
        text: String,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
    /// Вывод локальной слеш-команды CLI (system/local_command): это не ответ
    /// модели, а stdout команды, поэтому фронтенд показывает его как есть.
    CommandOutput {
        text: String,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
    /// Резюме контекста после /compact (isCompactSummary): служебный контекст,
    /// а не реплика пользователя; фронтенд показывает его свернутой карточкой.
    CompactSummary {
        text: String,
        #[serde(rename = "compactStats", skip_serializing_if = "Option::is_none")]
        compact_stats: Option<CompactStats>,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
    Thinking {
        text: String,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
    ToolUse {
        name: String,
        /// Структурированный ввод инструмента: фронтенд сам решает, как его показать.
        input: serde_json::Value,
        #[serde(rename = "toolUseId")]
        tool_use_id: Option<String>,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
    ToolResult {
        text: String,
        #[serde(rename = "isError")]
        is_error: bool,
        #[serde(rename = "toolUseId")]
        tool_use_id: Option<String>,
        #[serde(rename = "timestampMs")]
        timestamp_ms: Option<i64>,
    },
}

impl HistoryItem {
    /// Проставляет метку времени строки транскрипта всем вариантам.
    pub fn set_timestamp(&mut self, timestamp_ms: Option<i64>) {
        match self {
            HistoryItem::User { timestamp_ms: slot, .. }
            | HistoryItem::Assistant { timestamp_ms: slot, .. }
            | HistoryItem::CommandOutput { timestamp_ms: slot, .. }
            | HistoryItem::CompactSummary { timestamp_ms: slot, .. }
            | HistoryItem::Thinking { timestamp_ms: slot, .. }
            | HistoryItem::ToolUse { timestamp_ms: slot, .. }
            | HistoryItem::ToolResult { timestamp_ms: slot, .. } => *slot = timestamp_ms,
        }
    }
}

/// История сессии и контекст последнего вызова модели в основном потоке.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionHistory {
    pub items: Vec<HistoryItem>,
    /// Смещение в файле транскрипта, с которого читается более ранняя
    /// страница истории; None - дочитано до самого начала файла.
    #[serde(rename = "earlierOffset", skip_serializing_if = "Option::is_none")]
    pub earlier_offset: Option<u64>,
    /// Токены последнего вызова (input плюс кэш) либо размер контекста после
    /// сжатия; None, пока данных еще нет.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_used: Option<u64>,
    /// Имя модели последнего вызова: по нему фронтенд узнает размер окна.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_model: Option<String>,
    /// Разбивка последнего вызова: некэшированный вход.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_input: Option<u64>,
    /// Токены, прочитанные из кэша.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_cache_read: Option<u64>,
    /// Токены, записанные в кэш.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub context_cache_creation: Option<u64>,
}

/// Параметры запуска процесса Claude для сессии.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionStartRequest {
    pub session_id: String,
    pub cwd: String,
    pub resume: bool,
    /// Значение флага --model (из каталога моделей); None - модель CLI по умолчанию.
    #[serde(default)]
    pub model: Option<String>,
    /// Разрешить режим bypassPermissions в этой сессии: флаг CLI ставится
    /// только после явного подтверждения пользователя.
    #[serde(default)]
    pub allow_bypass_permissions: bool,
    /// Подключить страж правил безопасности автопилота (--settings с hooks).
    #[serde(default)]
    pub autonomy_guard: bool,
    /// MCP-серверы, выключенные в этой сессии (B9): исключаются из запуска.
    #[serde(default)]
    pub disabled_mcp_servers: Vec<String>,
    /// MCP-серверы, инструменты которых разрешены без подтверждения.
    #[serde(default)]
    pub allowed_mcp_servers: Vec<String>,
}

/// Живой процесс сессии: по нему фронтенд после перезагрузки окна
/// восстанавливает статус вкладки и снова подхватывает события.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveSessionInfo {
    pub session_id: String,
    /// Когда отправлен первый незавершенный ход (мс UNIX-эпохи); null - хода нет.
    pub busy_since_ms: Option<i64>,
    /// Процесс запущен с --allow-dangerously-skip-permissions.
    pub allow_bypass_permissions: bool,
    /// Процесс запущен со стражем правил безопасности автопилота.
    pub autonomy_guard: bool,
}

/// Событие сессии, уходящее во frontend через канал start_session.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionEvent {
    pub session_id: String,
    pub payload: serde_json::Value,
}
