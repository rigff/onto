//! Жизненный цикл процессов Claude Code: по одному процессу на открытую вкладку.
//! Каждая сессия общается по протоколу stream-json через stdin/stdout.

use std::collections::HashMap;
use std::io::Write;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager};

use super::permissions::PendingPermissions;
use super::{process, protocol, stream_reader};
use crate::models::{ImageAttachment, LiveSessionInfo, SessionEvent};

/// Канал событий сессии: поток чтения держит общую копию, а повторный
/// start_session (например, после перезагрузки окна) подменяет канал,
/// не перезапуская процесс.
#[derive(Clone)]
pub struct SessionEventSink {
    events: Arc<Mutex<Channel<SessionEvent>>>,
}

impl SessionEventSink {
    fn new(events: Channel<SessionEvent>) -> Self {
        Self { events: Arc::new(Mutex::new(events)) }
    }

    pub fn send(&self, event: SessionEvent) {
        let events = self.events.lock().unwrap();
        let _ = events.send(event);
    }

    fn replace(&self, events: Channel<SessionEvent>) {
        *self.events.lock().unwrap() = events;
    }
}

/// Живой процесс сессии: для управления хватает stdin и pid.
struct RunningSession {
    stdin: std::process::ChildStdin,
    pid: u32,
    /// Сколько ходов отправлено, но еще не завершено результатом: по нему
    /// фронтенд после перезагрузки окна понимает, что ответ еще идет.
    pending_turns: usize,
    /// Когда отправлен первый незавершенный ход (мс UNIX-эпохи); None - хода нет.
    busy_since_ms: Option<i64>,
    /// Процесс запущен с --allow-dangerously-skip-permissions.
    allow_bypass_permissions: bool,
    /// Остановка запрошена приложением (перезапуск/закрытие вкладки):
    /// watcher выхода не шлет session_exited, чтобы не сбить новый процесс.
    stop_requested: Arc<AtomicBool>,
    /// Куда уходят события процесса.
    events: SessionEventSink,
}

#[derive(Default)]
pub struct SessionProcessManager {
    sessions: Mutex<HashMap<String, RunningSession>>,
    permissions: PendingPermissions,
}

impl SessionProcessManager {
    /// Запускает процесс Claude; события идут в канал events.
    pub fn start(
        &self,
        app: &AppHandle,
        session_id: &str,
        cwd: &str,
        resume: bool,
        model: Option<&str>,
        allow_bypass_permissions: bool,
        events: Channel<SessionEvent>,
    ) -> Result<(), String> {
        let existing = {
            let sessions = self.sessions.lock().unwrap();
            sessions.get(session_id).map(|session| session.events.clone())
        };
        if let Some(sink) = existing {
            // Процесс уже запущен (например, окно перезагрузилось): канал
            // подменяем и повторяем initialize-handshake, чтобы фронтенд
            // снова получил каталог команд и моделей.
            sink.replace(events);
            let initialize = protocol::initialize(&format!("initialize-{session_id}"));
            let _ = self.write_frame(session_id, &initialize);
            return Ok(());
        }

        let mut args: Vec<String> = vec![
            "-p".into(),
            "--input-format".into(),
            "stream-json".into(),
            "--output-format".into(),
            "stream-json".into(),
            "--verbose".into(),
            "--include-partial-messages".into(),
            // CLI эхом возвращает наши stdin-сообщения в момент, когда реально
            // до них дошел: по uuid понимаем, что сообщение вышло из очереди.
            "--replay-user-messages".into(),
            "--permission-prompt-tool".into(),
            "stdio".into(),
            if resume { "--resume".into() } else { "--session-id".into() },
            session_id.into(),
        ];
        // Режим "без подтверждений" пользователь включил осознанно для этой
        // сессии: флаг делает bypassPermissions доступным для set_permission_mode.
        if allow_bypass_permissions {
            args.push("--allow-dangerously-skip-permissions".into());
        }
        // Модель, выбранная до старта сессии: CLI поднимется сразу с ней.
        if let Some(model) = model {
            args.push("--model".into());
            args.push(model.into());
        }

        let mut child = process::spawn_claude(cwd, &args)
            .map_err(|error| format!("Не удалось запустить claude: {error}"))?;

        let pid = child.id();
        let stdin = child.stdin.take().ok_or("Не удалось получить stdin процесса")?;
        let stdout = child.stdout.take().ok_or("Не удалось получить stdout процесса")?;
        let stderr = child.stderr.take().ok_or("Не удалось получить stderr процесса")?;

        let stop_requested = Arc::new(AtomicBool::new(false));
        let sink = SessionEventSink::new(events);
        self.sessions.lock().unwrap().insert(
            session_id.to_string(),
            RunningSession {
                stdin,
                pid,
                pending_turns: 0,
                busy_since_ms: None,
                allow_bypass_permissions,
                stop_requested: stop_requested.clone(),
                events: sink.clone(),
            },
        );

        // Стартовый handshake: ответ принесет каталог команд с описаниями.
        let initialize = protocol::initialize(&format!("initialize-{session_id}"));
        let _ = self.write_frame(session_id, &initialize);

        stream_reader::spawn_stdout_reader(app.clone(), session_id.to_string(), stdout, sink.clone());
        stream_reader::spawn_stderr_reader(session_id.to_string(), stderr, sink.clone());
        spawn_exit_watcher(app.clone(), session_id.to_string(), child, stop_requested, sink);
        Ok(())
    }

    pub fn send_message(
        &self,
        session_id: &str,
        uuid: &str,
        text: &str,
        images: &[ImageAttachment],
    ) -> Result<(), String> {
        self.write_frame(session_id, &protocol::user_message(uuid, text, images))?;
        self.mark_turn_sent(session_id);
        Ok(())
    }

    /// Отмечает отправленный ход: результат придет отдельным событием.
    fn mark_turn_sent(&self, session_id: &str) {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.get_mut(session_id) {
            if session.pending_turns == 0 {
                session.busy_since_ms = Some(now_millis());
            }
            session.pending_turns += 1;
        }
    }

    /// Результат хода пришел из потока: ход завершен (очередной, если их несколько).
    pub fn mark_turn_finished(&self, session_id: &str) {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.get_mut(session_id) {
            session.pending_turns = session.pending_turns.saturating_sub(1);
            if session.pending_turns == 0 {
                session.busy_since_ms = None;
            }
        }
    }

    /// Живые процессы с их ходами: переживают перезагрузку окна приложения.
    pub fn live_sessions(&self) -> Vec<LiveSessionInfo> {
        let mut live: Vec<LiveSessionInfo> = self
            .sessions
            .lock()
            .unwrap()
            .iter()
            .map(|(session_id, session)| LiveSessionInfo {
                session_id: session_id.clone(),
                busy_since_ms: session.busy_since_ms,
                allow_bypass_permissions: session.allow_bypass_permissions,
            })
            .collect();
        live.sort_by(|left, right| left.session_id.cmp(&right.session_id));
        live
    }

    /// Allow передает исходный ввод инструмента; Deny не прерывает ход.
    pub fn answer_permission(&self, session_id: &str, allow: bool) -> Result<(), String> {
        let frame = self.permissions.answer(session_id, allow)?;
        self.write_frame(session_id, &frame)
    }

    pub fn interrupt(&self, session_id: &str) -> Result<(), String> {
        self.write_frame(session_id, &protocol::interrupt(&format!("interrupt-{session_id}")))
    }

    /// Ответы на AskUserQuestion: исходный массив questions возвращается как
    /// есть, answers - карта { текст вопроса: label | "A, B" | свой текст }.
    pub fn answer_question(&self, session_id: &str, answers: Value) -> Result<(), String> {
        let frame = self.permissions.answer_question(session_id, answers)?;
        self.write_frame(session_id, &frame)
    }

    pub fn set_permission_mode(&self, session_id: &str, mode: &str) -> Result<(), String> {
        self.write_frame(session_id, &protocol::set_permission_mode(&format!("set-mode-{session_id}"), mode))
    }

    /// Останавливает сессию вместе с деревом процессов (claude держит bash).
    pub fn stop(&self, session_id: &str) -> Result<(), String> {
        let session = {
            let mut sessions = self.sessions.lock().unwrap();
            let Some(session) = sessions.remove(session_id) else {
                return Err("Сессия не запущена".to_string());
            };
            // Пометка до kill: watcher выхода не должен прислать session_exited,
            // иначе перезапуск сессии (режим без подтверждений) получит событие
            // выхода уже после старта нового процесса и сбросит его состояние.
            session.stop_requested.store(true, Ordering::Release);
            session
        };
        process::kill_process_tree(session.pid);
        Ok(())
    }

    /// Убивает все живые процессы: вызывается при выходе из приложения,
    /// чтобы осиротевшие claude не продолжали писать в транскрипты.
    pub fn stop_all(&self) {
        let ids: Vec<String> = self.sessions.lock().unwrap().keys().cloned().collect();
        for id in ids {
            let _ = self.stop(&id);
        }
    }

    pub fn remember_pending_permission(&self, session_id: &str, request: &Value) {
        self.permissions.remember(session_id, request);
    }

    pub fn set_model(&self, session_id: &str, model: &str) -> Result<(), String> {
        self.write_frame(session_id, &protocol::set_model(&format!("set-model-{session_id}"), model))
    }

    /// Останавливает фоновый процесс задачи сессии (кнопка «Выключить»).
    pub fn stop_task(&self, session_id: &str, task_id: &str) -> Result<(), String> {
        self.write_frame(
            session_id,
            &protocol::stop_task(&format!("stop-task-{session_id}-{task_id}"), task_id),
        )
    }

    /// Пишет один JSON-кадр в stdin процесса сессии.
    pub fn write_frame(&self, session_id: &str, frame: &Value) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        let session = sessions.get_mut(session_id).ok_or("Сессия не запущена")?;
        let mut line = serde_json::to_string(frame).map_err(|error| error.to_string())?;
        line.push('\n');
        session
            .stdin
            .write_all(line.as_bytes())
            .and_then(|_| session.stdin.flush())
            .map_err(|error| format!("Запись в claude не удалась: {error}"))
    }
}

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

/// Ждет завершения процесса и убирает сессию из реестра; фронтенд узнает
/// об этом из события session_exited (кроме намеренной остановки приложением).
fn spawn_exit_watcher(
    app: AppHandle,
    session_id: String,
    mut child: Child,
    stop_requested: Arc<AtomicBool>,
    events: SessionEventSink,
) {
    thread::spawn(move || {
        let code = child.wait().ok().and_then(|status| status.code());
        if !stop_requested.load(Ordering::Acquire) {
            events.send(SessionEvent {
                session_id: session_id.clone(),
                payload: serde_json::json!({ "kind": "session_exited", "code": code }),
            });
        }
        let manager = app.state::<SessionProcessManager>();
        manager.sessions.lock().unwrap().remove(&session_id);
        manager.permissions.forget(&session_id);
    });
}
