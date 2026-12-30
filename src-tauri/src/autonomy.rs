//! Автопилот сессии: Onto сам ведет сессию, пока не выйдет время.
//! После каждого хода шлет продолжение, на пороге контекста прерывает ход
//! и сжимает контекст, переживает ошибки API с backoff и ставит паузу после
//! серии ошибок. Состояние (app_data/autonomy.json) общее для окна и всех
//! устройств: команды приходят по Tauri IPC или веб-API, изменения уходят
//! подписчикам (Tauri-событие и WebSocket).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::claude::session_process::SessionProcessManager;

const AUTONOMY_FILE: &str = "autonomy.json";
/// Маркер завершения: агент пишет его в итоговом ответе, когда работа по
/// инструкции закончена. Автопилот видит маркер и завершает смену, а не шлет
/// продолжения до дедлайна.
pub const DONE_MARKER: &str = "AUTOPILOT_DONE";
/// Текст автопродолжения: по этому префиксу фронтенд рисует чип вместо
/// пузыря пользователя (и в живом потоке, и в истории).
pub const CONTINUE_TEXT: &str = "Продолжай автономную работу по инструкции: следующая задача. Если работы больше нет, напиши короткий итог и заверши ответ отдельной строкой AUTOPILOT_DONE.";
pub const AFTER_COMPACT_TEXT: &str = "Контекст диалога сжат. Проверь git status: незакоммиченные правки доведи и закоммить. Затем продолжай следующую задачу по инструкции. Если работы больше нет, напиши короткий итог и заверши ответ отдельной строкой AUTOPILOT_DONE.";
pub const COMPACT_TEXT: &str = "/compact";
/// Начало текста, которым упавшая проверка возвращается агенту на исправление:
/// по этому префиксу лента рисует чип вместо пузыря пользователя.
pub const VERIFY_FAILED_TEXT: &str = "Проверки после хода не прошли";
const CONTINUE_DELAY_MS: u64 = 1500;
const INTERRUPT_COOLDOWN_MS: i64 = 180_000;
const MAX_FAILURES: u32 = 5;
const BACKOFF_BASE_MS: u64 = 30_000;
const BACKOFF_MAX_MS: u64 = 300_000;
const DEFAULT_CONTEXT_WINDOW: u64 = 1_000_000;
const DEFAULT_THRESHOLD: f64 = 85.0;
const VERIFY_MAX_ATTEMPTS_DEFAULT: u32 = 2;
const VERIFY_COMMANDS_LIMIT: usize = 8;
const VERIFY_COMMAND_MAX_CHARS: usize = 300;
/// Задача сессии: три поля по 2000 символов из UI плюс подписи - с запасом,
/// чтобы ограничения задачи не пропадали из промпта проверок молча.
const SPEC_TEXT_MAX_CHARS: usize = 8000;
/// Сколько символов вывода одной проверки храним в отчете для показа.
const VERIFY_OUTPUT_MAX_CHARS: usize = 4000;
/// Сколько символов вывода уходит агенту в тексте исправления.
const VERIFY_PROMPT_OUTPUT_MAX_CHARS: usize = 2500;
/// Предохранитель от зависшей команды проверки (watch-режим и т.п.).
const VERIFY_COMMAND_TIMEOUT_MS: u64 = 120_000;
/// Потолок лимита расходов смены: защита от опечатки в поле суммы.
const BUDGET_MAX_USD: f64 = 100_000.0;
/// Ответ на resume/extend смены, упершейся в лимит расходов.
const BUDGET_EXHAUSTED_ERROR: &str =
    "Лимит расходов смены исчерпан: запустите новую смену с большим лимитом";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AutonomyStatus {
    Active,
    Paused,
    Finished,
}

/// Итог одной команды проверки после хода.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyCommandResult {
    pub command: String,
    pub ok: bool,
    pub exit_code: Option<i32>,
    /// Вывод команды (stdout и stderr), хвост при переполнении.
    #[serde(default)]
    pub output: String,
}

/// Отчет о проверках после одного хода автопилота.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyReport {
    pub ran_at: i64,
    pub ok: bool,
    pub results: Vec<VerifyCommandResult>,
}

/// Публичное состояние автопилота одной сессии.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutonomyState {
    pub session_id: String,
    pub status: AutonomyStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    pub started_at: i64,
    pub end_at: i64,
    #[serde(default)]
    pub instruction: String,
    pub context_threshold: f64,
    pub context_window: u64,
    pub guard_enabled: bool,
    /// Настройки, зафиксированные при запуске (Настройки -> Автопилот).
    #[serde(default = "default_max_failures")]
    pub max_failures: u32,
    #[serde(default = "default_continue_delay_ms")]
    pub continue_delay_ms: u64,
    #[serde(default = "default_retry_base_ms")]
    pub retry_base_ms: u64,
    #[serde(default = "default_retry_max_ms")]
    pub retry_max_ms: u64,
    #[serde(default = "default_continue_text")]
    pub continue_text: String,
    #[serde(default = "default_after_compact_text")]
    pub after_compact_text: String,
    /// Закрепленная задача сессии (цель, критерии, ограничения): напоминается
    /// агенту при возврате упавшей проверки.
    #[serde(default)]
    pub spec: String,
    pub turns: u32,
    pub compactions: u32,
    pub failures: u32,
    pub context_used: u64,
    pub updated_at: i64,
    /// Папка сессии, в которой выполняются проверки после хода.
    #[serde(default)]
    pub cwd: String,
    /// Команды проверки после каждого хода; пусто - проверок нет.
    #[serde(default)]
    pub verify_commands: Vec<String>,
    /// Сколько раз упавшую проверку возвращаем агенту до паузы.
    #[serde(default = "default_verify_max_attempts")]
    pub verify_max_attempts: u32,
    /// Неудачных кругов проверки подряд с последнего прохода.
    #[serde(default)]
    pub verify_failures: u32,
    /// Проверки идут прямо сейчас.
    #[serde(default)]
    pub verify_running: bool,
    /// Последний отчет о проверках: показывается в ленте и после перезагрузки.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_verify: Option<VerifyReport>,
    /// Лимит расходов смены в долларах; 0 - без лимита.
    #[serde(default)]
    pub budget_usd: f64,
    /// Расход смены: сумма total_cost_usd ответов модели с запуска.
    #[serde(default)]
    pub spent_usd: f64,
}

fn default_verify_max_attempts() -> u32 {
    VERIFY_MAX_ATTEMPTS_DEFAULT
}

fn default_max_failures() -> u32 {
    MAX_FAILURES
}
fn default_continue_delay_ms() -> u64 {
    CONTINUE_DELAY_MS
}
fn default_retry_base_ms() -> u64 {
    BACKOFF_BASE_MS
}
fn default_retry_max_ms() -> u64 {
    BACKOFF_MAX_MS
}
fn default_continue_text() -> String {
    CONTINUE_TEXT.to_string()
}
fn default_after_compact_text() -> String {
    AFTER_COMPACT_TEXT.to_string()
}

/// Запрос запуска автопилота (и из окна, и из веб-API).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutonomyStartRequest {
    pub session_id: String,
    #[serde(default)]
    pub instruction: String,
    #[serde(default)]
    pub end_at: Option<i64>,
    #[serde(default)]
    pub duration_minutes: Option<u32>,
    #[serde(default)]
    pub context_threshold: Option<f64>,
    #[serde(default)]
    pub context_window: Option<u64>,
    #[serde(default)]
    pub guard_enabled: Option<bool>,
    #[serde(default)]
    pub max_failures: Option<u32>,
    #[serde(default)]
    pub continue_delay_ms: Option<u64>,
    #[serde(default)]
    pub retry_base_ms: Option<u64>,
    #[serde(default)]
    pub retry_max_ms: Option<u64>,
    #[serde(default)]
    pub continue_text: Option<String>,
    #[serde(default)]
    pub after_compact_text: Option<String>,
    /// Закрепленная задача сессии для проверок после хода (B8).
    #[serde(default)]
    pub spec: Option<String>,
    /// Папка сессии: в ней запускаются проверки после хода.
    #[serde(default)]
    pub cwd: Option<String>,
    #[serde(default)]
    pub verify_commands: Option<Vec<String>>,
    #[serde(default)]
    pub verify_max_attempts: Option<u32>,
    /// Лимит расходов смены в долларах (B13); 0 или пусто - без лимита.
    #[serde(default)]
    pub budget_usd: Option<f64>,
}

/// Управление: pause | resume | stop | extend.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AutonomyControlRequest {
    pub session_id: String,
    pub action: String,
    #[serde(default)]
    pub minutes: Option<u32>,
    #[serde(default)]
    pub reason: Option<String>,
}

/// Получатель изменений состояния: окно Tauri или веб-сокеты.
pub trait AutonomySink: Send + Sync {
    fn state_changed(&self, states: &[AutonomyState]);
}

/// Внутреннее состояние, не сериализуемое: фазы и поколение таймеров.
#[derive(Default)]
struct Runtime {
    /// Меняется при каждом запуске/паузе: старые таймеры видят чужое поколение.
    generation: u64,
    interrupt_pending: bool,
    compacting: bool,
    last_interrupt_at: i64,
    /// За текущий ход основной агент вызывал инструменты.
    saw_tool_use: bool,
    /// В ответе агента встретился маркер завершения AUTOPILOT_DONE.
    done_marker: bool,
    /// Нормализованный финальный текст прошлого хода: ловим повтор итога.
    last_result_text: String,
    /// Идут проверки после хода: продолжение ждет их результата.
    verifying: bool,
}

struct Stored {
    state: AutonomyState,
    runtime: Runtime,
}

#[derive(Clone, Copy)]
enum ContinueKind {
    Continue,
    AfterCompact,
    Compact,
}

/// Что делать после хода (или после его проверок).
enum Next {
    Nothing,
    Finish,
    Compact(u64),
    AfterCompact(u64, u64),
    Continue(u64, u64),
    Verify(u64),
    ReturnToAgent(String),
}

/// Итог проверок после хода: прошли, вернуть агенту или поставить паузу.
enum VerifyDecision {
    Pass,
    ReturnToAgent { attempt: u32 },
    Pause,
}

pub struct AutonomyManager {
    path: PathBuf,
    data_dir: PathBuf,
    inner: Mutex<HashMap<String, Stored>>,
    sinks: Mutex<Vec<Arc<dyn AutonomySink>>>,
    process: OnceLock<Arc<SessionProcessManager>>,
}

impl AutonomyManager {
    pub fn new(data_dir: &Path) -> Self {
        let path = data_dir.join(AUTONOMY_FILE);
        let mut inner: HashMap<String, Stored> = HashMap::new();
        let mut changed = false;
        if let Ok(text) = std::fs::read_to_string(&path) {
            if let Ok(states) = serde_json::from_str::<Vec<AutonomyState>>(&text) {
                for mut state in states {
                    // Приложение перезапускалось: процессы сессий уже не живы,
                    // автопилот ждет, пока его продолжат вручную.
                    if state.status == AutonomyStatus::Active {
                        state.status = AutonomyStatus::Paused;
                        state.reason = Some("app-restart".to_string());
                        state.updated_at = now_millis();
                        changed = true;
                    }
                    // Проверки после хода в умершем процессе не продолжаются:
                    // иначе в ленте навсегда останется спиннер «Проверяю».
                    if state.verify_running {
                        state.verify_running = false;
                        changed = true;
                    }
                    inner.insert(
                        state.session_id.clone(),
                        Stored {
                            state,
                            runtime: Runtime { generation: 1, ..Runtime::default() },
                        },
                    );
                }
            }
        }
        let manager = Self {
            path,
            data_dir: data_dir.to_path_buf(),
            inner: Mutex::new(inner),
            sinks: Mutex::new(Vec::new()),
            process: OnceLock::new(),
        };
        if changed {
            manager.publish();
        }
        manager
    }

    /// Связывает автопилот с менеджером процессов (отправка, interrupt, занятость).
    pub fn attach_process(&self, manager: Arc<SessionProcessManager>) {
        let _ = self.process.set(manager);
    }

    fn process(&self) -> Option<Arc<SessionProcessManager>> {
        self.process.get().cloned()
    }

    pub fn subscribe(&self, sink: Arc<dyn AutonomySink>) {
        self.sinks.lock().unwrap().push(sink);
    }

    pub fn snapshot(&self) -> Vec<AutonomyState> {
        let mut states: Vec<AutonomyState> =
            self.inner.lock().unwrap().values().map(|stored| stored.state.clone()).collect();
        states.sort_by(|left, right| left.session_id.cmp(&right.session_id));
        states
    }

    fn publish(&self) {
        let states = self.snapshot();
        if let Ok(text) = serde_json::to_string_pretty(&states) {
            let temp_path = self.path.with_extension("json.part");
            if std::fs::write(&temp_path, text).is_ok() {
                let _ = std::fs::rename(&temp_path, &self.path);
            }
        }
        let sinks: Vec<Arc<dyn AutonomySink>> = self.sinks.lock().unwrap().clone();
        for sink in sinks {
            sink.state_changed(&states);
        }
    }

    /// Файл настроек с PreToolUse-стражем для запуска процесса сессии с
    /// правилами безопасности автопилота (`--settings`).
    pub fn ensure_guard_settings(&self) -> Option<String> {
        let dir = self.data_dir.join("autonomy");
        std::fs::create_dir_all(&dir).ok()?;
        let script = dir.join("guard-hook.mjs");
        std::fs::write(&script, GUARD_SCRIPT).ok()?;
        let script_path = script.to_string_lossy().replace('\\', "/");
        let command = format!("node \"{script_path}\"");
        let settings = serde_json::json!({
            "hooks": {
                "PreToolUse": [
                    {
                        "matcher": "Bash",
                        "hooks": [
                            { "type": "command", "command": command, "timeout": 10 }
                        ]
                    }
                ]
            }
        });
        let settings_path = dir.join("guard-settings.json");
        std::fs::write(&settings_path, serde_json::to_string_pretty(&settings).ok()?).ok()?;
        Some(settings_path.to_string_lossy().to_string())
    }

    pub fn start(&self, request: AutonomyStartRequest) -> Result<AutonomyState, String> {
        if !is_valid_session_id(&request.session_id) {
            return Err("Некорректный идентификатор сессии".to_string());
        }
        let now = now_millis();
        let end_at = request
            .end_at
            .or_else(|| request.duration_minutes.map(|minutes| now + i64::from(minutes) * 60_000))
            .unwrap_or(now + 8 * 60 * 60 * 1000);
        if end_at <= now {
            return Err("Время автопилота уже вышло".to_string());
        }
        let verify_commands = sanitize_verify_commands(request.verify_commands.unwrap_or_default());
        let cwd = request.cwd.unwrap_or_default().trim().to_string();
        if !verify_commands.is_empty() && !Path::new(&cwd).is_dir() {
            return Err("Для проверок после хода нужна существующая папка сессии".to_string());
        }
        let state = AutonomyState {
            session_id: request.session_id.clone(),
            status: AutonomyStatus::Active,
            reason: None,
            started_at: now,
            end_at,
            instruction: request.instruction.trim().to_string(),
            context_threshold: request.context_threshold.unwrap_or(DEFAULT_THRESHOLD).clamp(1.0, 99.0),
            context_window: request.context_window.unwrap_or(DEFAULT_CONTEXT_WINDOW).max(1000),
            guard_enabled: request.guard_enabled.unwrap_or(true),
            max_failures: request.max_failures.unwrap_or(MAX_FAILURES).clamp(1, 50),
            continue_delay_ms: request.continue_delay_ms.unwrap_or(CONTINUE_DELAY_MS).clamp(0, 60_000),
            retry_base_ms: request.retry_base_ms.unwrap_or(BACKOFF_BASE_MS).clamp(1_000, 600_000),
            retry_max_ms: {
                let base = request.retry_base_ms.unwrap_or(BACKOFF_BASE_MS).clamp(1_000, 600_000);
                request.retry_max_ms.unwrap_or(BACKOFF_MAX_MS).clamp(base, 3_600_000)
            },
            continue_text: non_empty_or(request.continue_text, CONTINUE_TEXT),
            after_compact_text: non_empty_or(request.after_compact_text, AFTER_COMPACT_TEXT),
            spec: request
                .spec
                .unwrap_or_default()
                .trim()
                .chars()
                .take(SPEC_TEXT_MAX_CHARS)
                .collect(),
            turns: 0,
            compactions: 0,
            failures: 0,
            context_used: 0,
            updated_at: now,
            cwd,
            verify_commands,
            verify_max_attempts: request
                .verify_max_attempts
                .unwrap_or(VERIFY_MAX_ATTEMPTS_DEFAULT)
                .clamp(1, 5),
            verify_failures: 0,
            verify_running: false,
            last_verify: None,
            budget_usd: normalize_budget_usd(request.budget_usd),
            spent_usd: 0.0,
        };
        {
            let mut inner = self.inner.lock().unwrap();
            // Новая смена поверх идущей обнулила бы ее расход и счетчики:
            // сначала пусть текущую поставят на паузу или остановят.
            if let Some(stored) = inner.get(&state.session_id) {
                if stored.state.status == AutonomyStatus::Active {
                    return Err("Автопилот уже идет: поставьте его на паузу или остановите".to_string());
                }
            }
            let generation = inner
                .get(&state.session_id)
                .map(|stored| stored.runtime.generation)
                .unwrap_or(0)
                + 1;
            inner.insert(
                state.session_id.clone(),
                Stored {
                    state: state.clone(),
                    runtime: Runtime { generation, ..Runtime::default() },
                },
            );
        }
        self.publish();
        Ok(state)
    }

    pub fn control(self: &Arc<Self>, request: AutonomyControlRequest) -> Result<(), String> {
        let now = now_millis();
        match request.action.as_str() {
            "pause" => {
                {
                    let mut inner = self.inner.lock().unwrap();
                    if let Some(stored) = inner.get_mut(&request.session_id) {
                        if stored.state.status == AutonomyStatus::Active {
                            stored.state.status = AutonomyStatus::Paused;
                            stored.state.reason = Some(request.reason.unwrap_or_else(|| "manual".to_string()));
                            stored.state.updated_at = now;
                            stored.state.verify_running = false;
                            stored.runtime.generation += 1;
                            stored.runtime.interrupt_pending = false;
                            stored.runtime.compacting = false;
                            stored.runtime.verifying = false;
                        }
                    }
                }
                self.publish();
                Ok(())
            }
            "stop" => {
                let mut inner = self.inner.lock().unwrap();
                inner.remove(&request.session_id);
                drop(inner);
                self.publish();
                Ok(())
            }
            "resume" => {
                let generation;
                {
                    let mut inner = self.inner.lock().unwrap();
                    let Some(stored) = inner.get_mut(&request.session_id) else {
                        return Err("Автопилот для этой сессии не запущен".to_string());
                    };
                    if now >= stored.state.end_at {
                        return Err("Время автопилота вышло: продлите его".to_string());
                    }
                    if budget_exceeded(&stored.state) {
                        return Err(BUDGET_EXHAUSTED_ERROR.to_string());
                    }
                    stored.state.status = AutonomyStatus::Active;
                    stored.state.reason = None;
                    stored.state.failures = 0;
                    // Ручное продолжение дает проверкам новый запас попыток.
                    stored.state.verify_failures = 0;
                    stored.state.verify_running = false;
                    stored.state.updated_at = now;
                    stored.runtime.generation += 1;
                    stored.runtime.interrupt_pending = false;
                    stored.runtime.compacting = false;
                    stored.runtime.verifying = false;
                    stored.runtime.saw_tool_use = false;
                    stored.runtime.done_marker = false;
                    stored.runtime.last_result_text.clear();
                    generation = stored.runtime.generation;
                }
                self.publish();
                self.schedule(&request.session_id, generation, ContinueKind::Continue, CONTINUE_DELAY_MS);
                Ok(())
            }
            "extend" => {
                let minutes = i64::from(request.minutes.unwrap_or(60).clamp(1, 24 * 60));
                let mut resume_generation: Option<u64> = None;
                {
                    let mut inner = self.inner.lock().unwrap();
                    if let Some(stored) = inner.get_mut(&request.session_id) {
                        // Продление добавляет только время: смену, вставшую из-за
                        // бюджета, оно не оживит, пока лимит не поднят новой сменой.
                        if stored.state.status == AutonomyStatus::Finished
                            && budget_exceeded(&stored.state)
                        {
                            return Err(BUDGET_EXHAUSTED_ERROR.to_string());
                        }
                        let base = stored.state.end_at.max(now);
                        stored.state.end_at = base + minutes * 60_000;
                        if stored.state.status == AutonomyStatus::Finished {
                            stored.state.status = AutonomyStatus::Active;
                            stored.state.reason = None;
                            stored.state.failures = 0;
                            stored.state.verify_failures = 0;
                            stored.state.verify_running = false;
                            stored.runtime.generation += 1;
                            stored.runtime.interrupt_pending = false;
                            stored.runtime.compacting = false;
                            stored.runtime.verifying = false;
                            stored.runtime.saw_tool_use = false;
                            stored.runtime.done_marker = false;
                            stored.runtime.last_result_text.clear();
                            resume_generation = Some(stored.runtime.generation);
                        }
                        stored.state.updated_at = now;
                    }
                }
                self.publish();
                if let Some(generation) = resume_generation {
                    self.schedule(&request.session_id, generation, ContinueKind::Continue, CONTINUE_DELAY_MS);
                }
                Ok(())
            }
            _ => Err("Неизвестное действие автопилота".to_string()),
        }
    }

    /// Наблюдение за сообщениями основного агента: были ли вызовы
    /// инструментов и написал ли он маркер завершения автопилота.
    pub fn note_assistant(&self, session_id: &str, has_tool_use: bool, text: &str) {
        let mut inner = self.inner.lock().unwrap();
        let Some(stored) = inner.get_mut(session_id) else { return };
        if stored.state.status != AutonomyStatus::Active {
            return;
        }
        if has_tool_use {
            stored.runtime.saw_tool_use = true;
        }
        if contains_done_marker(text) {
            stored.runtime.done_marker = true;
        }
    }

    /// Занятость контекста из usage ответа ассистента: на пороге прерываем
    /// ход, чтобы затем сжать контекст (если агент не заканчивает ход сам).
    pub fn note_context_usage(self: &Arc<Self>, session_id: &str, tokens: u64) {
        let now = now_millis();
        let generation = {
            let mut inner = self.inner.lock().unwrap();
            let Some(stored) = inner.get_mut(session_id) else { return };
            if stored.state.status != AutonomyStatus::Active {
                return;
            }
            stored.state.context_used = tokens;
            if stored.runtime.compacting || stored.runtime.interrupt_pending || stored.runtime.verifying {
                return;
            }
            if now >= stored.state.end_at || !threshold_reached(&stored.state) {
                return;
            }
            if now - stored.runtime.last_interrupt_at < INTERRUPT_COOLDOWN_MS {
                return;
            }
            stored.runtime.last_interrupt_at = now;
            stored.runtime.interrupt_pending = true;
            stored.runtime.generation
        };
        let Some(process) = self.process() else { return };
        if process.is_live(session_id) && process.is_busy(session_id) {
            let _ = process.interrupt(session_id);
        } else {
            // Ход уже не идет: сбрасываем ожидание, продолжение разбудит result.
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.runtime.generation == generation {
                    stored.runtime.interrupt_pending = false;
                }
            }
        }
    }

    /// Ход стоил денег (total_cost_usd из result): копим расход смены.
    /// Нулевые и нечисловые суммы не считаем; после завершения смены ручные
    /// ходы в расход не попадают.
    pub fn note_cost(&self, session_id: &str, cost_usd: Option<f64>) {
        let Some(cost) = cost_usd.filter(|amount| amount.is_finite() && *amount > 0.0) else {
            return;
        };
        let mut changed = false;
        {
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.state.status != AutonomyStatus::Finished {
                    stored.state.spent_usd += cost;
                    stored.state.updated_at = now_millis();
                    changed = true;
                }
            }
        }
        if changed {
            self.publish();
        }
    }

    /// Ход завершен (`result`). busy_remaining - в очереди CLI остались
    /// сообщения, и следом придет еще один result: тогда ничего не решаем.
    /// result_text и num_turns нужны, чтобы понять, что задача уже выполнена:
    /// маркер AUTOPILOT_DONE, повтор итога или ответ без инструментов на
    /// продолжение завершают смену вместо бесконечных "Продолжай...".
    pub fn on_result(
        self: &Arc<Self>,
        session_id: &str,
        is_error: bool,
        busy_remaining: bool,
        result_text: &str,
        num_turns: Option<u64>,
    ) {
        if busy_remaining {
            return;
        }
        let now = now_millis();
        let mut changed = false;
        let next = {
            let mut inner = self.inner.lock().unwrap();
            let Some(stored) = inner.get_mut(session_id) else { return };
            if stored.state.status != AutonomyStatus::Active {
                return;
            }
            if now >= stored.state.end_at {
                stored.state.status = AutonomyStatus::Finished;
                stored.state.reason = Some("timeout".to_string());
                stored.state.updated_at = now;
                stored.runtime.generation += 1;
                clear_verifying(stored);
                changed = true;
                Next::Finish
            } else if budget_exceeded(&stored.state) {
                // Лимит расходов смены исчерпан: дальше не продолжаем.
                stored.state.status = AutonomyStatus::Finished;
                stored.state.reason = Some("budget".to_string());
                stored.state.updated_at = now;
                stored.runtime.generation += 1;
                clear_verifying(stored);
                changed = true;
                Next::Finish
            } else if stored.runtime.verifying {
                // Идут проверки после хода: судьбу смены решит их итог
                // (on_verified). Result, пришедший в это время (например,
                // ручной ход человека), второй раз решения не принимает.
                return;
            } else if is_error {
                if stored.runtime.interrupt_pending {
                    // Наш interrupt на пороге контекста: теперь сессия свободна,
                    // можно отправить /compact (в занятой сессии команда не работает).
                    stored.runtime.interrupt_pending = false;
                    changed = true;
                    Next::Compact(stored.runtime.generation)
                } else {
                    stored.state.failures += 1;
                    stored.state.updated_at = now;
                    changed = true;
                    if stored.state.failures >= stored.state.max_failures {
                        stored.state.status = AutonomyStatus::Paused;
                        stored.state.reason = Some("api-errors".to_string());
                        stored.runtime.generation += 1;
                        clear_verifying(stored);
                        Next::Nothing
                    } else {
                        let delay = backoff_ms(
                            stored.state.failures,
                            stored.state.retry_base_ms,
                            stored.state.retry_max_ms,
                        );
                        Next::Continue(stored.runtime.generation, delay)
                    }
                }
            } else if num_turns == Some(0) && !stored.runtime.compacting {
                // Результат локальной слеш-команды (/rename, /model, ...):
                // это не ход агента, автопилот по нему ничего не решает.
                Next::Nothing
            } else {
                stored.state.failures = 0;
                stored.state.updated_at = now;
                changed = true;
                if stored.runtime.compacting {
                    stored.runtime.compacting = false;
                    Next::AfterCompact(stored.runtime.generation, stored.state.continue_delay_ms)
                } else if !stored.state.verify_commands.is_empty()
                    && !stored.state.cwd.is_empty()
                    && !stored.runtime.verifying
                {
                    // Проверки после хода: продолжение и завершение решаются
                    // только после их результата (см. on_verified).
                    stored.runtime.verifying = true;
                    stored.state.verify_running = true;
                    Next::Verify(stored.runtime.generation)
                } else {
                    decide_after_success(stored, result_text)
                }
            }
        };
        if changed {
            self.publish();
        }
        match next {
            Next::Compact(generation) => self.schedule(session_id, generation, ContinueKind::Compact, 0),
            Next::AfterCompact(generation, delay) => {
                self.schedule(session_id, generation, ContinueKind::AfterCompact, delay)
            }
            Next::Continue(generation, delay) => {
                self.schedule(session_id, generation, ContinueKind::Continue, delay)
            }
            Next::Verify(generation) => {
                self.schedule_verification(session_id, generation, result_text.to_string())
            }
            Next::Finish | Next::Nothing | Next::ReturnToAgent(_) => {}
        }
    }

    /// Проверки после хода завершились: зеленые - продолжаем как обычно,
    /// красные - возвращаем вывод агенту или ставим автопилот на паузу.
    pub fn on_verified(
        self: &Arc<Self>,
        session_id: &str,
        generation: u64,
        report: VerifyReport,
        result_text: String,
    ) {
        let now = now_millis();
        let next = {
            let mut inner = self.inner.lock().unwrap();
            let Some(stored) = inner.get_mut(session_id) else { return };
            if stored.state.status != AutonomyStatus::Active
                || stored.runtime.generation != generation
                || !stored.runtime.verifying
            {
                return;
            }
            stored.runtime.verifying = false;
            stored.state.verify_running = false;
            stored.state.updated_at = now;
            if report.ok {
                stored.state.verify_failures = 0;
            } else {
                stored.state.verify_failures += 1;
            }
            let decision = verify_decision(
                report.ok,
                stored.state.verify_failures,
                stored.state.verify_max_attempts,
            );
            let prompt = match &decision {
                VerifyDecision::ReturnToAgent { attempt } => Some(build_verify_prompt(
                    &report,
                    *attempt,
                    stored.state.verify_max_attempts,
                    &stored.state.spec,
                )),
                _ => None,
            };
            stored.state.last_verify = Some(report);
            if now >= stored.state.end_at {
                stored.state.status = AutonomyStatus::Finished;
                stored.state.reason = Some("timeout".to_string());
                stored.runtime.generation += 1;
                Next::Nothing
            } else if budget_exceeded(&stored.state) {
                stored.state.status = AutonomyStatus::Finished;
                stored.state.reason = Some("budget".to_string());
                stored.runtime.generation += 1;
                Next::Nothing
            } else {
                match decision {
                    VerifyDecision::Pass => decide_after_success(stored, &result_text),
                    VerifyDecision::ReturnToAgent { .. } => {
                        Next::ReturnToAgent(prompt.unwrap_or_default())
                    }
                    VerifyDecision::Pause => {
                        stored.state.status = AutonomyStatus::Paused;
                        stored.state.reason = Some("verify-failed".to_string());
                        stored.runtime.generation += 1;
                        Next::Nothing
                    }
                }
            }
        };
        self.publish();
        match next {
            Next::Compact(generation) => self.schedule(session_id, generation, ContinueKind::Compact, 0),
            Next::AfterCompact(generation, delay) => {
                self.schedule(session_id, generation, ContinueKind::AfterCompact, delay)
            }
            Next::Continue(generation, delay) => {
                self.schedule(session_id, generation, ContinueKind::Continue, delay)
            }
            Next::ReturnToAgent(prompt) => {
                self.return_verify_failures(session_id, generation, &prompt)
            }
            Next::Finish | Next::Nothing | Next::Verify(_) => {}
        }
    }

    /// Запускает проверки в фоне: команды идут по очереди в папке сессии.
    fn schedule_verification(
        self: &Arc<Self>,
        session_id: &str,
        generation: u64,
        result_text: String,
    ) {
        let manager = Arc::clone(self);
        let session_id = session_id.to_string();
        thread::spawn(move || {
            let (cwd, commands) = {
                let inner = manager.inner.lock().unwrap();
                let Some(stored) = inner.get(&session_id) else { return };
                (stored.state.cwd.clone(), stored.state.verify_commands.clone())
            };
            if cwd.trim().is_empty() || commands.is_empty() {
                return;
            }
            let report = run_verification(&cwd, &commands);
            manager.on_verified(&session_id, generation, report, result_text);
        });
    }

    /// Шлет агенту вывод упавших проверок на исправление. Если процесса нет
    /// или он занят, честно ставим автопилот на паузу.
    fn return_verify_failures(self: &Arc<Self>, session_id: &str, generation: u64, prompt: &str) {
        let Some(process) = self.process() else {
            self.pause_verify_failed(session_id, generation);
            return;
        };
        if !process.is_live(session_id) || process.is_busy(session_id) {
            // Сессия занята (например, пишет человек): следующий result снова
            // прогонит проверки, поверх чужого хода не лезем.
            return;
        }
        let uuid = new_uuid();
        if process.send_message(session_id, &uuid, prompt, &[], None).is_err() {
            self.pause_verify_failed(session_id, generation);
            return;
        }
        let now = now_millis();
        let mut changed = false;
        {
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.state.status == AutonomyStatus::Active
                    && stored.runtime.generation == generation
                {
                    stored.state.turns += 1;
                    stored.state.updated_at = now;
                    stored.runtime.saw_tool_use = false;
                    stored.runtime.done_marker = false;
                    changed = true;
                }
            }
        }
        if changed {
            self.publish();
        }
    }

    fn pause_verify_failed(self: &Arc<Self>, session_id: &str, generation: u64) {
        let now = now_millis();
        let mut changed = false;
        {
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.state.status == AutonomyStatus::Active
                    && stored.runtime.generation == generation
                {
                    stored.state.status = AutonomyStatus::Paused;
                    stored.state.reason = Some("verify-failed".to_string());
                    stored.state.updated_at = now;
                    stored.runtime.generation += 1;
                    clear_verifying(stored);
                    changed = true;
                }
            }
        }
        if changed {
            self.publish();
        }
    }

    /// Процесс сессии завершился: активный автопилот встает на паузу.
    pub fn on_session_exited(&self, session_id: &str) {
        let now = now_millis();
        let mut changed = false;
        {
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.state.status == AutonomyStatus::Active {
                    stored.state.status = AutonomyStatus::Paused;
                    stored.state.reason = Some("process-exited".to_string());
                    stored.state.updated_at = now;
                    stored.state.verify_running = false;
                    stored.runtime.generation += 1;
                    stored.runtime.interrupt_pending = false;
                    stored.runtime.compacting = false;
                    stored.runtime.verifying = false;
                    changed = true;
                }
            }
        }
        if changed {
            self.publish();
        }
    }

    fn schedule(self: &Arc<Self>, session_id: &str, generation: u64, kind: ContinueKind, delay_ms: u64) {
        let manager = Arc::clone(self);
        let session_id = session_id.to_string();
        thread::spawn(move || {
            if delay_ms > 0 {
                thread::sleep(Duration::from_millis(delay_ms));
            }
            manager.fire(&session_id, generation, kind);
        });
    }

    /// Таймер сработал: отправляем продолжение (или /compact), если
    /// автопилот все еще активен, сессия жива и свободна.
    fn fire(self: &Arc<Self>, session_id: &str, generation: u64, kind: ContinueKind) {
        let now = now_millis();
        let (stop_reason, text) = {
            let inner = self.inner.lock().unwrap();
            let Some(stored) = inner.get(session_id) else { return };
            if stored.state.status != AutonomyStatus::Active
                || stored.runtime.generation != generation
            {
                return;
            }
            if now >= stored.state.end_at {
                (Some("timeout"), String::new())
            } else if budget_exceeded(&stored.state) {
                (Some("budget"), String::new())
            } else {
                let text = match kind {
                    ContinueKind::Continue => stored.state.continue_text.clone(),
                    ContinueKind::AfterCompact => stored.state.after_compact_text.clone(),
                    ContinueKind::Compact => COMPACT_TEXT.to_string(),
                };
                (None, text)
            }
        };
        if let Some(reason) = stop_reason {
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.state.status == AutonomyStatus::Active
                    && stored.runtime.generation == generation
                {
                    stored.state.status = AutonomyStatus::Finished;
                    stored.state.reason = Some(reason.to_string());
                    stored.state.updated_at = now;
                    stored.runtime.generation += 1;
                    clear_verifying(stored);
                }
            }
            drop(inner);
            self.publish();
            return;
        }
        let Some(process) = self.process() else { return };
        if !process.is_live(session_id) || process.is_busy(session_id) {
            // Сессия занята другим сообщением: следующий result разбудит автопилот.
            return;
        }
        let uuid = new_uuid();
        if process.send_message(session_id, &uuid, &text, &[], None).is_err() {
            return;
        }
        let mut changed = false;
        {
            let mut inner = self.inner.lock().unwrap();
            if let Some(stored) = inner.get_mut(session_id) {
                if stored.runtime.generation == generation {
                    match kind {
                        ContinueKind::Continue | ContinueKind::AfterCompact => {
                            stored.state.turns += 1;
                            // Новый ход: признаки завершения прошлого хода сбрасываем.
                            stored.runtime.saw_tool_use = false;
                            stored.runtime.done_marker = false;
                        }
                        ContinueKind::Compact => {
                            stored.state.compactions += 1;
                            stored.state.context_used = 0;
                            stored.runtime.compacting = true;
                        }
                    }
                    stored.state.updated_at = now;
                    changed = true;
                }
            }
        }
        if changed {
            self.publish();
        }
    }
}

/// Агент сообщил, что работа по инструкции закончена: завершаем смену.
fn finish_done(stored: &mut Stored) {
    stored.state.status = AutonomyStatus::Finished;
    stored.state.reason = Some("done".to_string());
    stored.runtime.generation += 1;
    stored.runtime.saw_tool_use = false;
    stored.runtime.done_marker = false;
    clear_verifying(stored);
}

/// Смена остановилась или ушла в паузу: признаков идущих проверок в
/// состоянии больше нет, иначе в ленте залипнет «Проверяю после хода...».
fn clear_verifying(stored: &mut Stored) {
    stored.state.verify_running = false;
    stored.runtime.verifying = false;
}

/// Решение после успешного хода (и пройденных проверок): маркер завершения,
/// повтор итога, ответ без инструментов, сжатие контекста или продолжение.
fn decide_after_success(stored: &mut Stored, result_text: &str) -> Next {
    if contains_done_marker(result_text) || stored.runtime.done_marker {
        finish_done(stored);
        return Next::Finish;
    }
    if is_repeated_result(
        &stored.runtime.last_result_text,
        result_text,
        stored.runtime.saw_tool_use,
    ) {
        finish_done(stored);
        return Next::Finish;
    }
    let normalized = normalize_result_text(result_text);
    if !normalized.is_empty() {
        stored.runtime.last_result_text = normalized;
    }
    if stored.state.turns > 0 && !stored.runtime.saw_tool_use && !result_text.trim().is_empty() {
        // На продолжение агент ответил текстом без инструментов:
        // работы по инструкции больше нет, это его итог.
        finish_done(stored);
        return Next::Finish;
    }
    if threshold_reached(&stored.state) {
        Next::Compact(stored.runtime.generation)
    } else {
        Next::Continue(stored.runtime.generation, stored.state.continue_delay_ms)
    }
}

/// Судьба упавшей проверки: первые max_attempts кругов возвращаем агенту,
/// дальше - пауза, чтобы смена не крутилась на красных проверках.
fn verify_decision(ok: bool, failures_after: u32, max_attempts: u32) -> VerifyDecision {
    if ok {
        return VerifyDecision::Pass;
    }
    if failures_after > max_attempts.max(1) {
        VerifyDecision::Pause
    } else {
        VerifyDecision::ReturnToAgent { attempt: failures_after }
    }
}

/// Текст агенту с выводом упавших проверок; закрепленная задача сессии
/// (цель и критерии приемки) напоминается рядом.
fn build_verify_prompt(
    report: &VerifyReport,
    attempt: u32,
    max_attempts: u32,
    spec: &str,
) -> String {
    let mut prompt = format!(
        "{VERIFY_FAILED_TEXT} (попытка исправления {attempt} из {max_attempts}). Исправь ошибки и заверши ответ, когда проверки пройдут.\n"
    );
    for result in report.results.iter().filter(|result| !result.ok) {
        prompt.push_str(&format!("\nКоманда: {}\n", result.command));
        match result.exit_code {
            Some(code) => prompt.push_str(&format!("Код возврата: {code}\n")),
            None => prompt.push_str("Код возврата: нет (процесс не завершился штатно)\n"),
        }
        if !result.output.trim().is_empty() {
            prompt.push_str("Вывод:\n");
            prompt.push_str(&tail_chars(result.output.trim(), VERIFY_PROMPT_OUTPUT_MAX_CHARS));
            prompt.push('\n');
        }
    }
    let spec = spec.trim();
    if !spec.is_empty() {
        prompt.push_str("\nЗадача и критерии сессии:\n");
        prompt.push_str(spec);
        prompt.push('\n');
    }
    prompt
}

/// Команды проверки из настроек: без пустых и дублей, не больше лимита.
fn sanitize_verify_commands(commands: Vec<String>) -> Vec<String> {
    let mut cleaned: Vec<String> = Vec::new();
    for command in commands {
        let line = command.trim();
        if line.is_empty() {
            continue;
        }
        let line: String = line.chars().take(VERIFY_COMMAND_MAX_CHARS).collect();
        if cleaned.contains(&line) {
            continue;
        }
        cleaned.push(line);
        if cleaned.len() >= VERIFY_COMMANDS_LIMIT {
            break;
        }
    }
    cleaned
}

/// Прогоняет команды проверки по очереди в папке сессии.
fn run_verification(cwd: &str, commands: &[String]) -> VerifyReport {
    let mut results = Vec::with_capacity(commands.len());
    let mut all_ok = true;
    for command in commands {
        let result = run_verify_command(cwd, command);
        if !result.ok {
            all_ok = false;
        }
        results.push(result);
    }
    VerifyReport {
        ran_at: now_millis(),
        ok: all_ok,
        results,
    }
}

fn run_verify_command(cwd: &str, command: &str) -> VerifyCommandResult {
    let (sender, receiver) = std::sync::mpsc::channel();
    let cwd_owned = cwd.to_string();
    let command_owned = command.to_string();
    thread::spawn(move || {
        let outcome = crate::shell_command::run_shell_command_blocking(&cwd_owned, &command_owned);
        let _ = sender.send(outcome);
    });
    match receiver.recv_timeout(Duration::from_millis(VERIFY_COMMAND_TIMEOUT_MS)) {
        Ok(Ok(result)) => {
            let output = combine_output(&result.stdout, &result.stderr);
            VerifyCommandResult {
                command: command.to_string(),
                ok: result.exit_code == Some(0),
                exit_code: result.exit_code,
                output: tail_chars(&output, VERIFY_OUTPUT_MAX_CHARS),
            }
        }
        Ok(Err(error)) => VerifyCommandResult {
            command: command.to_string(),
            ok: false,
            exit_code: None,
            output: error,
        },
        Err(_) => VerifyCommandResult {
            command: command.to_string(),
            ok: false,
            exit_code: None,
            output: format!(
                "Команда не завершилась за {} с и была прервана",
                VERIFY_COMMAND_TIMEOUT_MS / 1000
            ),
        },
    }
}

fn combine_output(stdout: &str, stderr: &str) -> String {
    let stdout = stdout.trim_end();
    let stderr = stderr.trim_end();
    match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout.to_string(),
        (true, false) => stderr.to_string(),
        (true, true) => String::new(),
    }
}

/// Хвост строки в пределах лимита символов: у ошибок сборки важнее конец.
fn tail_chars(text: &str, limit: usize) -> String {
    let count = text.chars().count();
    if count <= limit {
        return text.to_string();
    }
    let skip = count - limit;
    let tail: String = text.chars().skip(skip).collect();
    format!("...{tail}")
}

/// Маркер завершения в тексте ответа (регистр букв не важен).
fn contains_done_marker(text: &str) -> bool {
    text.to_ascii_uppercase().contains(DONE_MARKER)
}

/// Финальный текст для сравнения повторов: нижний регистр, одиночные пробелы.
fn normalize_result_text(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn long_words(normalized: &str) -> HashSet<String> {
    normalized
        .split(|symbol: char| !symbol.is_alphanumeric())
        .filter(|word| word.chars().count() >= 4)
        .map(str::to_lowercase)
        .collect()
}

/// Агент повторяет тот же итог: новых задач нет, а автопилот его только
/// пинает продолжениями. После хода с инструментами порог выше: работа могла
/// законно пересказывать похожий итог.
fn is_repeated_result(previous_normalized: &str, current: &str, saw_tool_use: bool) -> bool {
    if previous_normalized.is_empty() {
        return false;
    }
    let current_normalized = normalize_result_text(current);
    if current_normalized.is_empty() {
        return false;
    }
    if current_normalized == previous_normalized {
        return current_normalized.chars().count() >= 40;
    }
    let previous_words = long_words(previous_normalized);
    let current_words = long_words(&current_normalized);
    if previous_words.len() < 12 || current_words.len() < 12 {
        return false;
    }
    let shared = previous_words.intersection(&current_words).count() as f64;
    let total = previous_words.union(&current_words).count() as f64;
    let threshold = if saw_tool_use { 0.88 } else { 0.78 };
    shared / total >= threshold
}

fn threshold_reached(state: &AutonomyState) -> bool {
    if state.context_window == 0 || state.context_used == 0 {
        return false;
    }
    let percent = state.context_used as f64 / state.context_window as f64 * 100.0;
    percent >= state.context_threshold
}

/// Лимит расходов смены задан и уже исчерпан.
fn budget_exceeded(state: &AutonomyState) -> bool {
    state.budget_usd > 0.0 && state.spent_usd >= state.budget_usd
}

/// Лимит расходов из запроса: отрицательный и нечисловой выключают контроль,
/// слишком большой ограничен потолком.
fn normalize_budget_usd(value: Option<f64>) -> f64 {
    match value {
        Some(amount) if amount.is_finite() && amount > 0.0 => amount.min(BUDGET_MAX_USD),
        _ => 0.0,
    }
}

fn backoff_ms(failures: u32, base_ms: u64, max_ms: u64) -> u64 {
    let shift = failures.saturating_sub(1).min(6);
    base_ms.saturating_mul(1u64 << shift).min(max_ms)
}

fn non_empty_or(value: Option<String>, fallback: &str) -> String {
    value
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

fn is_valid_session_id(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|symbol| symbol.is_ascii_alphanumeric() || symbol == '-')
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

/// UUID для сообщения автопилота.
fn new_uuid() -> String {
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_nanos() as u64)
            .unwrap_or(0);
        bytes[..8].copy_from_slice(&nanos.to_le_bytes());
        bytes[8..].copy_from_slice(&nanos.rotate_left(29).to_le_bytes());
    }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    let hex: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[0..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..32]
    )
}

const GUARD_SCRIPT: &str = include_str!("autonomy-guard.mjs");

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_manager(name: &str) -> (Arc<AutonomyManager>, PathBuf) {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("onto-autonomy-{name}-{}-{unique}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        (Arc::new(AutonomyManager::new(&dir)), dir)
    }

    fn start_request(session_id: &str, minutes: u32) -> AutonomyStartRequest {
        AutonomyStartRequest {
            session_id: session_id.to_string(),
            instruction: String::new(),
            end_at: None,
            duration_minutes: Some(minutes),
            context_threshold: Some(85.0),
            context_window: Some(1_000_000),
            guard_enabled: Some(true),
            max_failures: None,
            continue_delay_ms: None,
            retry_base_ms: None,
            retry_max_ms: None,
            continue_text: None,
            after_compact_text: None,
            spec: None,
            cwd: None,
            verify_commands: None,
            verify_max_attempts: None,
            budget_usd: None,
        }
    }

    fn sample_state() -> AutonomyState {
        AutonomyState {
            session_id: "s-1".into(),
            status: AutonomyStatus::Active,
            reason: None,
            started_at: 0,
            end_at: 1,
            instruction: String::new(),
            context_threshold: 85.0,
            context_window: 1_000_000,
            guard_enabled: true,
            max_failures: MAX_FAILURES,
            continue_delay_ms: CONTINUE_DELAY_MS,
            retry_base_ms: BACKOFF_BASE_MS,
            retry_max_ms: BACKOFF_MAX_MS,
            continue_text: CONTINUE_TEXT.to_string(),
            after_compact_text: AFTER_COMPACT_TEXT.to_string(),
            spec: String::new(),
            turns: 0,
            compactions: 0,
            failures: 0,
            context_used: 0,
            updated_at: 0,
            cwd: String::new(),
            verify_commands: Vec::new(),
            verify_max_attempts: VERIFY_MAX_ATTEMPTS_DEFAULT,
            verify_failures: 0,
            verify_running: false,
            last_verify: None,
            budget_usd: 0.0,
            spent_usd: 0.0,
        }
    }

    struct RecordingSink(Mutex<Vec<Vec<AutonomyState>>>);
    impl AutonomySink for RecordingSink {
        fn state_changed(&self, states: &[AutonomyState]) {
            self.0.lock().unwrap().push(states.to_vec());
        }
    }

    #[test]
    fn start_creates_active_state_and_broadcasts() {
        let (manager, dir) = temp_manager("start");
        let sink = Arc::new(RecordingSink(Mutex::new(Vec::new())));
        manager.subscribe(sink.clone());
        let state = manager.start(start_request("s-1", 60)).unwrap();
        assert_eq!(state.status, AutonomyStatus::Active);
        assert_eq!(state.context_threshold, 85.0);
        assert_eq!(sink.0.lock().unwrap().len(), 1);
        // Состояние переживает перезапуск: активный становится паузой.
        let reopened = AutonomyManager::new(&dir);
        let restored = reopened.snapshot();
        assert_eq!(restored.len(), 1);
        assert_eq!(restored[0].status, AutonomyStatus::Paused);
        assert_eq!(restored[0].reason.as_deref(), Some("app-restart"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_bad_start_requests() {
        let (manager, dir) = temp_manager("validate");
        assert!(manager.start(start_request("bad/id", 60)).is_err());
        let mut expired = start_request("s-1", 60);
        expired.end_at = Some(now_millis() - 1000);
        assert!(manager.start(expired).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn pause_resume_stop_and_extend_change_status() {
        let (manager, dir) = temp_manager("control");
        manager.start(start_request("s-1", 60)).unwrap();
        manager
            .control(AutonomyControlRequest {
                session_id: "s-1".into(),
                action: "pause".into(),
                minutes: None,
                reason: Some("interrupted".into()),
            })
            .unwrap();
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Paused);
        assert_eq!(state.reason.as_deref(), Some("interrupted"));

        manager
            .control(AutonomyControlRequest {
                session_id: "s-1".into(),
                action: "resume".into(),
                minutes: None,
                reason: None,
            })
            .unwrap();
        assert_eq!(manager.snapshot()[0].status, AutonomyStatus::Active);

        let before = manager.snapshot()[0].end_at;
        manager
            .control(AutonomyControlRequest {
                session_id: "s-1".into(),
                action: "extend".into(),
                minutes: Some(30),
                reason: None,
            })
            .unwrap();
        assert!(manager.snapshot()[0].end_at >= before);

        manager
            .control(AutonomyControlRequest {
                session_id: "s-1".into(),
                action: "stop".into(),
                minutes: None,
                reason: None,
            })
            .unwrap();
        assert!(manager.snapshot().is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn exited_session_pauses_active_autopilot() {
        let (manager, dir) = temp_manager("exited");
        manager.start(start_request("s-1", 60)).unwrap();
        manager.on_session_exited("s-1");
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Paused);
        assert_eq!(state.reason.as_deref(), Some("process-exited"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn backoff_grows_and_is_capped() {
        assert_eq!(backoff_ms(1, 30_000, 300_000), 30_000);
        assert_eq!(backoff_ms(2, 30_000, 300_000), 60_000);
        assert_eq!(backoff_ms(3, 30_000, 300_000), 120_000);
        assert_eq!(backoff_ms(4, 30_000, 300_000), 240_000);
        assert_eq!(backoff_ms(5, 30_000, 300_000), 300_000);
        assert_eq!(backoff_ms(9, 30_000, 300_000), 300_000);
        // Свои настройки: другая база и потолок.
        assert_eq!(backoff_ms(2, 10_000, 15_000), 15_000);
    }

    #[test]
    fn settings_are_stored_from_start_request() {
        let (manager, dir) = temp_manager("settings");
        let mut request = start_request("s-1", 60);
        request.max_failures = Some(3);
        request.continue_delay_ms = Some(500);
        request.retry_base_ms = Some(5_000);
        request.retry_max_ms = Some(45_000);
        request.continue_text = Some("  Дальше по плану  ".into());
        request.after_compact_text = Some("   ".into());
        let state = manager.start(request).unwrap();
        assert_eq!(state.max_failures, 3);
        assert_eq!(state.continue_delay_ms, 500);
        assert_eq!(state.retry_base_ms, 5_000);
        assert_eq!(state.retry_max_ms, 45_000);
        assert_eq!(state.continue_text, "Дальше по плану");
        // Пустой текст заменяется текстом по умолчанию.
        assert_eq!(state.after_compact_text, AFTER_COMPACT_TEXT);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn quiet_request(session_id: &str) -> AutonomyStartRequest {
        let mut request = start_request(session_id, 60);
        request.continue_delay_ms = Some(0);
        request
    }

    fn set_turns(manager: &Arc<AutonomyManager>, session_id: &str, turns: u32) {
        let mut inner = manager.inner.lock().unwrap();
        inner.get_mut(session_id).unwrap().state.turns = turns;
    }

    #[test]
    fn start_over_active_is_rejected_and_keeps_state() {
        let (manager, dir) = temp_manager("start-active");
        let mut request = quiet_request("s-1");
        request.budget_usd = Some(5.0);
        manager.start(request).unwrap();
        manager.note_cost("s-1", Some(1.5));
        assert!(manager.start(quiet_request("s-1")).is_err());
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Active);
        assert!((state.spent_usd - 1.5).abs() < 1e-9);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn app_restart_clears_stuck_verify_running() {
        let (manager, dir) = temp_manager("restart-verify");
        manager.start(quiet_request("s-1")).unwrap();
        {
            let mut inner = manager.inner.lock().unwrap();
            let stored = inner.get_mut("s-1").unwrap();
            stored.state.verify_running = true;
            stored.runtime.verifying = true;
        }
        manager.publish();
        drop(manager);
        let restarted = Arc::new(AutonomyManager::new(&dir));
        let state = restarted.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Paused);
        assert_eq!(state.reason.as_deref(), Some("app-restart"));
        assert!(!state.verify_running);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn terminal_result_clears_verification_flags() {
        let (manager, dir) = temp_manager("verify-clear");
        manager.start(quiet_request("s-1")).unwrap();
        {
            let mut inner = manager.inner.lock().unwrap();
            let stored = inner.get_mut("s-1").unwrap();
            stored.state.verify_running = true;
            stored.runtime.verifying = true;
            stored.state.end_at = now_millis() - 1;
        }
        manager.on_result("s-1", false, false, "Ход.", Some(1));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Finished);
        assert!(!state.verify_running);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn result_while_verifying_is_ignored_until_verified() {
        let (manager, dir) = temp_manager("verify-race");
        let work = dir.join("cwd");
        std::fs::create_dir_all(&work).unwrap();
        manager.start(verify_request("s-1", &work, &["echo ok"], 2)).unwrap();
        manager.on_result("s-1", false, false, "Шаг сделан.", Some(1));
        assert!(manager.snapshot()[0].verify_running);
        // Пока проверки идут, пришел result ручного хода с маркером завершения:
        // он не должен завершить смену до итога проверок.
        manager.on_result("s-1", false, false, "AUTOPILOT_DONE", Some(1));
        let still = manager.snapshot().remove(0);
        assert_eq!(still.status, AutonomyStatus::Active);
        let verified = wait_for_verification(&manager, "s-1");
        assert_eq!(verified.status, AutonomyStatus::Active);
        assert!(!verified.verify_running);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn done_marker_in_result_finishes_autopilot() {
        let (manager, dir) = temp_manager("done-marker");
        manager.start(quiet_request("s-1")).unwrap();
        manager.on_result("s-1", false, false, "Короткий итог.\nAUTOPILOT_DONE", Some(1));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Finished);
        assert_eq!(state.reason.as_deref(), Some("done"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn done_marker_from_assistant_finishes_autopilot() {
        let (manager, dir) = temp_manager("done-assistant");
        manager.start(quiet_request("s-1")).unwrap();
        manager.note_assistant("s-1", false, "Все готово.\nautopilot_done");
        manager.on_result("s-1", false, false, "Все готово.", Some(1));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Finished);
        assert_eq!(state.reason.as_deref(), Some("done"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_tools_turn_after_continue_finishes_autopilot() {
        let (manager, dir) = temp_manager("no-tools");
        manager.start(quiet_request("s-1")).unwrap();
        set_turns(&manager, "s-1", 1);
        manager.on_result("s-1", false, false, "Задачи выполнены, итог во вложении.", Some(1));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Finished);
        assert_eq!(state.reason.as_deref(), Some("done"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn first_turn_without_tools_does_not_finish() {
        let (manager, dir) = temp_manager("first-turn");
        manager.start(quiet_request("s-1")).unwrap();
        manager.on_result("s-1", false, false, "Начинаю с плана.", Some(1));
        assert_eq!(manager.snapshot()[0].status, AutonomyStatus::Active);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn turn_with_tools_keeps_autopilot_running() {
        let (manager, dir) = temp_manager("tools");
        manager.start(quiet_request("s-1")).unwrap();
        set_turns(&manager, "s-1", 1);
        manager.note_assistant("s-1", true, "Сделал шаг");
        manager.on_result("s-1", false, false, "Сделал шаг, продолжаю дальше.", Some(2));
        assert_eq!(manager.snapshot()[0].status, AutonomyStatus::Active);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn local_command_result_is_ignored() {
        let (manager, dir) = temp_manager("local-command");
        manager.start(quiet_request("s-1")).unwrap();
        set_turns(&manager, "s-1", 1);
        manager.on_result("s-1", false, false, "Session renamed to: X", Some(0));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Active);
        assert_eq!(state.turns, 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn repeated_summary_finishes_autopilot() {
        let (manager, dir) = temp_manager("repeat");
        manager.start(quiet_request("s-1")).unwrap();
        set_turns(&manager, "s-1", 1);
        let summary = "Сделано: палитра команд, пресеты папок и git-чип в шапке. Проверки: typecheck чистый, сборка прошла, стенд 38 из 38, impeccable detect без новых замечаний. Осталось проверить человеку живой Tauri и экран телефона.";
        manager.note_assistant("s-1", true, "Проверил git status");
        manager.on_result("s-1", false, false, summary, Some(2));
        assert_eq!(manager.snapshot()[0].status, AutonomyStatus::Active);
        manager.note_assistant("s-1", true, "Еще раз проверил git status");
        manager.on_result("s-1", false, false, summary, Some(2));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.status, AutonomyStatus::Finished);
        assert_eq!(state.reason.as_deref(), Some("done"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn repeated_result_similarity() {
        let long = "Сделано: палитра команд, пресеты папок и git-чип в шапке. Проверки: typecheck чистый, сборка прошла, стенд 38 из 38, impeccable detect без новых замечаний.";
        assert!(is_repeated_result(&normalize_result_text(long), long, true));
        assert!(!is_repeated_result("", long, false));
        assert!(!is_repeated_result(&normalize_result_text("короткий ответ"), "короткий ответ", false));
        let other = "Начал новую задачу: чиню верстку настроек и добавляю анимацию раскрытия разделов, потом прогоню проверки на стенде.";
        assert!(!is_repeated_result(&normalize_result_text(long), other, false));
    }

    #[test]
    fn threshold_uses_percent_of_window() {
        let mut built = sample_state();
        built.context_used = 849_999;
        assert!(!threshold_reached(&built));
        built.context_used = 850_000;
        assert!(threshold_reached(&built));
    }

    #[test]
    fn guard_settings_file_is_written() {
        let (manager, dir) = temp_manager("guard");
        let settings_path = manager.ensure_guard_settings().unwrap();
        let text = std::fs::read_to_string(&settings_path).unwrap();
        assert!(text.contains("PreToolUse"));
        assert!(text.contains("guard-hook.mjs"));
        assert!(dir.join("autonomy").join("guard-hook.mjs").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn verify_request(
        session_id: &str,
        cwd: &Path,
        commands: &[&str],
        max_attempts: u32,
    ) -> AutonomyStartRequest {
        let mut request = quiet_request(session_id);
        request.cwd = Some(cwd.to_string_lossy().to_string());
        request.verify_commands = Some(commands.iter().map(|command| command.to_string()).collect());
        request.verify_max_attempts = Some(max_attempts);
        request
    }

    fn wait_for_verification(manager: &Arc<AutonomyManager>, session_id: &str) -> AutonomyState {
        for _ in 0..400 {
            let states = manager.snapshot();
            if let Some(state) = states.iter().find(|state| state.session_id == session_id) {
                if !state.verify_running && state.last_verify.is_some() {
                    return state.clone();
                }
            }
            thread::sleep(Duration::from_millis(25));
        }
        panic!("проверки не завершились");
    }

    #[test]
    fn verify_decision_returns_failures_to_agent_then_pauses() {
        assert!(matches!(verify_decision(true, 3, 2), VerifyDecision::Pass));
        assert!(matches!(verify_decision(false, 1, 2), VerifyDecision::ReturnToAgent { attempt: 1 }));
        assert!(matches!(verify_decision(false, 2, 2), VerifyDecision::ReturnToAgent { attempt: 2 }));
        assert!(matches!(verify_decision(false, 3, 2), VerifyDecision::Pause));
        assert!(matches!(verify_decision(false, 1, 1), VerifyDecision::ReturnToAgent { attempt: 1 }));
        assert!(matches!(verify_decision(false, 2, 1), VerifyDecision::Pause));
    }

    #[test]
    fn verify_prompt_lists_failed_commands_and_output() {
        let report = VerifyReport {
            ran_at: 1,
            ok: false,
            results: vec![
                VerifyCommandResult {
                    command: "npm run typecheck".into(),
                    ok: true,
                    exit_code: Some(0),
                    output: "ok".into(),
                },
                VerifyCommandResult {
                    command: "npm test".into(),
                    ok: false,
                    exit_code: Some(1),
                    output: "1 тест упал".into(),
                },
            ],
        };
        let prompt = build_verify_prompt(&report, 1, 2, "");
        assert!(prompt.starts_with(VERIFY_FAILED_TEXT));
        assert!(prompt.contains("попытка исправления 1 из 2"));
        assert!(prompt.contains("Команда: npm test"));
        assert!(prompt.contains("Код возврата: 1"));
        assert!(prompt.contains("1 тест упал"));
        assert!(!prompt.contains("npm run typecheck"));
        assert!(!prompt.contains("Задача и критерии сессии"));
        let with_spec = build_verify_prompt(&report, 1, 2, "Цель: зеленый CI\nКритерии: typecheck и тесты");
        assert!(with_spec.contains("Задача и критерии сессии:\nЦель: зеленый CI"));
    }

    #[test]
    fn start_sanitizes_verify_commands_and_requires_cwd() {
        let (manager, dir) = temp_manager("verify-start");
        let mut request = quiet_request("s-1");
        request.verify_commands = Some(vec![
            "  echo ok  ".into(),
            "".into(),
            "echo ok".into(),
            "exit 1".into(),
        ]);
        assert!(manager.start(request.clone()).is_err());
        request.cwd = Some(dir.to_string_lossy().to_string());
        request.verify_max_attempts = Some(99);
        let state = manager.start(request).unwrap();
        assert_eq!(state.verify_commands, vec!["echo ok".to_string(), "exit 1".to_string()]);
        assert_eq!(state.verify_max_attempts, 5);
        assert_eq!(state.cwd, dir.to_string_lossy());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn passing_verification_runs_commands_and_continues() {
        let (manager, dir) = temp_manager("verify-pass");
        let request = verify_request("s-1", &dir, &["echo verify-ok"], 1);
        manager.start(request).unwrap();
        manager.on_result("s-1", false, false, "Ход завершен.", Some(1));
        let state = wait_for_verification(&manager, "s-1");
        let report = state.last_verify.as_ref().unwrap();
        assert!(report.ok);
        assert_eq!(report.results.len(), 1);
        assert_eq!(report.results[0].command, "echo verify-ok");
        assert_eq!(report.results[0].exit_code, Some(0));
        assert!(report.results[0].output.contains("verify-ok"));
        assert_eq!(state.status, AutonomyStatus::Active);
        assert_eq!(state.verify_failures, 0);
        assert!(!state.verify_running);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn failing_verification_pauses_autopilot_with_report() {
        let (manager, dir) = temp_manager("verify-fail");
        let request = verify_request("s-1", &dir, &["echo broken-output && exit 3"], 1);
        manager.start(request).unwrap();
        manager.on_result("s-1", false, false, "Готово.", Some(1));
        // Процесса нет: вывод проверки агенту не отправить, поэтому пауза.
        let mut state = manager.snapshot().remove(0);
        for _ in 0..400 {
            state = manager.snapshot().remove(0);
            if state.status == AutonomyStatus::Paused {
                break;
            }
            thread::sleep(Duration::from_millis(25));
        }
        assert_eq!(state.status, AutonomyStatus::Paused);
        assert_eq!(state.reason.as_deref(), Some("verify-failed"));
        let report = state.last_verify.as_ref().unwrap();
        assert!(!report.ok);
        assert!(!report.results[0].ok);
        assert_eq!(report.results[0].exit_code, Some(3));
        assert!(report.results[0].output.contains("broken-output"));
        assert_eq!(state.verify_failures, 1);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn old_state_json_loads_without_verify_fields() {
        let old = r#"{"sessionId":"s-old","status":"paused","startedAt":1,"endAt":2,"contextThreshold":85.0,"contextWindow":1000000,"guardEnabled":true,"turns":1,"compactions":0,"failures":0,"contextUsed":0,"updatedAt":1}"#;
        let state: AutonomyState = serde_json::from_str(old).unwrap();
        assert!(state.verify_commands.is_empty());
        assert_eq!(state.verify_max_attempts, VERIFY_MAX_ATTEMPTS_DEFAULT);
        assert!(!state.verify_running);
        assert!(state.last_verify.is_none());
        assert!(state.cwd.is_empty());
        assert_eq!(state.budget_usd, 0.0);
        assert_eq!(state.spent_usd, 0.0);
    }

    #[test]
    fn budget_is_stored_from_start_request() {
        let (manager, dir) = temp_manager("budget-start");
        let mut request = quiet_request("s-1");
        request.budget_usd = Some(2.5);
        let state = manager.start(request).unwrap();
        assert_eq!(state.budget_usd, 2.5);
        assert_eq!(state.spent_usd, 0.0);
        // Отрицательный лимит выключает контроль расходов, огромный ограничен.
        let mut negative = quiet_request("s-2");
        negative.budget_usd = Some(-3.0);
        assert_eq!(manager.start(negative).unwrap().budget_usd, 0.0);
        let mut huge = quiet_request("s-3");
        huge.budget_usd = Some(1_000_000.0);
        assert_eq!(manager.start(huge).unwrap().budget_usd, BUDGET_MAX_USD);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn budget_limit_stops_autopilot() {
        let (manager, dir) = temp_manager("budget-stop");
        let mut request = quiet_request("s-1");
        request.budget_usd = Some(1.0);
        manager.start(request).unwrap();
        manager.note_cost("s-1", Some(0.4));
        assert_eq!(manager.snapshot()[0].spent_usd, 0.4);
        manager.on_result("s-1", false, false, "Шаг сделан.", Some(2));
        assert_eq!(manager.snapshot()[0].status, AutonomyStatus::Active);
        // Ход добил расход до лимита: смена завершается, а не шлет продолжение.
        manager.note_cost("s-1", Some(0.6));
        manager.on_result("s-1", false, false, "Еще шаг.", Some(2));
        let state = manager.snapshot().remove(0);
        assert_eq!(state.spent_usd, 1.0);
        assert_eq!(state.status, AutonomyStatus::Finished);
        assert_eq!(state.reason.as_deref(), Some("budget"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn cost_notes_ignore_invalid_and_finished_shifts() {
        let (manager, dir) = temp_manager("budget-note");
        let mut request = quiet_request("s-1");
        request.budget_usd = Some(5.0);
        manager.start(request).unwrap();
        manager.note_cost("s-1", None);
        manager.note_cost("s-1", Some(0.0));
        manager.note_cost("s-1", Some(-1.0));
        manager.note_cost("s-1", Some(f64::NAN));
        assert_eq!(manager.snapshot()[0].spent_usd, 0.0);
        manager.note_cost("s-1", Some(0.25));
        manager.note_cost("s-1", Some(0.25));
        assert_eq!(manager.snapshot()[0].spent_usd, 0.5);
        // Завершенная смена ручные ходы в расход не добавляет.
        manager.on_result("s-1", false, false, "Готово.\nAUTOPILOT_DONE", Some(1));
        manager.note_cost("s-1", Some(1.5));
        assert_eq!(manager.snapshot()[0].spent_usd, 0.5);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn resume_and_extend_refuse_exhausted_budget() {
        let (manager, dir) = temp_manager("budget-refuse");
        let mut request = quiet_request("s-1");
        request.budget_usd = Some(0.5);
        manager.start(request).unwrap();
        manager.note_cost("s-1", Some(0.5));
        manager.on_result("s-1", false, false, "Шаг.", Some(2));
        assert_eq!(manager.snapshot()[0].reason.as_deref(), Some("budget"));
        let resume = manager.control(AutonomyControlRequest {
            session_id: "s-1".into(),
            action: "resume".into(),
            minutes: None,
            reason: None,
        });
        assert_eq!(resume.unwrap_err(), BUDGET_EXHAUSTED_ERROR);
        let extend = manager.control(AutonomyControlRequest {
            session_id: "s-1".into(),
            action: "extend".into(),
            minutes: Some(30),
            reason: None,
        });
        assert_eq!(extend.unwrap_err(), BUDGET_EXHAUSTED_ERROR);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn budget_exceeded_needs_limit_and_reached_spend() {
        let mut built = sample_state();
        built.spent_usd = 10.0;
        assert!(!budget_exceeded(&built));
        built.budget_usd = 5.0;
        assert!(budget_exceeded(&built));
        built.spent_usd = 4.99;
        assert!(!budget_exceeded(&built));
        assert_eq!(normalize_budget_usd(Some(f64::INFINITY)), 0.0);
        assert_eq!(normalize_budget_usd(Some(f64::NAN)), 0.0);
        assert_eq!(normalize_budget_usd(Some(0.0)), 0.0);
    }
}
