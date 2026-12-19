//! Жизненный цикл процессов Claude Code: по одному процессу на открытую вкладку.
//! Каждая сессия общается по протоколу stream-json через stdin/stdout.

use std::collections::HashMap;
use std::io::Write;
use std::process::Child;
use std::sync::Mutex;
use std::thread;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};

use super::permissions::PendingPermissions;
use super::{process, protocol, stream_reader};
use crate::models::{ImageAttachment, SessionEvent};

/// Живой процесс сессии: для управления хватает stdin и pid.
struct RunningSession {
    stdin: std::process::ChildStdin,
    pid: u32,
}

#[derive(Default)]
pub struct SessionProcessManager {
    sessions: Mutex<HashMap<String, RunningSession>>,
    permissions: PendingPermissions,
}

impl SessionProcessManager {
    /// Запускает процесс Claude; события уходят через emit "session-event".
    pub fn start(
        &self,
        app: &AppHandle,
        session_id: &str,
        cwd: &str,
        resume: bool,
        model: Option<&str>,
    ) -> Result<(), String> {
        if self.sessions.lock().unwrap().contains_key(session_id) {
            // Процесс уже запущен (например, окно перезагрузилось): повторяем
            // initialize-handshake, чтобы фронтенд снова получил каталог
            // команд и моделей.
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

        self.sessions.lock().unwrap().insert(session_id.to_string(), RunningSession { stdin, pid });

        // Стартовый handshake: ответ принесет каталог команд с описаниями.
        let initialize = protocol::initialize(&format!("initialize-{session_id}"));
        let _ = self.write_frame(session_id, &initialize);

        stream_reader::spawn_stdout_reader(app.clone(), session_id.to_string(), stdout);
        stream_reader::spawn_stderr_reader(app.clone(), session_id.to_string(), stderr);
        spawn_exit_watcher(app.clone(), session_id.to_string(), child);
        Ok(())
    }

    pub fn send_message(
        &self,
        session_id: &str,
        uuid: &str,
        text: &str,
        images: &[ImageAttachment],
    ) -> Result<(), String> {
        self.write_frame(session_id, &protocol::user_message(uuid, text, images))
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
        let session = self.sessions.lock().unwrap().remove(session_id);
        let Some(session) = session else {
            return Err("Сессия не запущена".to_string());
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

/// Ждет завершения процесса и убирает сессию из реестра; фронтенд узнает
/// об этом из события session_exited.
fn spawn_exit_watcher(app: AppHandle, session_id: String, mut child: Child) {
    thread::spawn(move || {
        let code = child.wait().ok().and_then(|status| status.code());
        let _ = app.emit(
            "session-event",
            SessionEvent {
                session_id: session_id.clone(),
                payload: serde_json::json!({ "kind": "session_exited", "code": code }),
            },
        );
        let manager = app.state::<SessionProcessManager>();
        manager.sessions.lock().unwrap().remove(&session_id);
        manager.permissions.forget(&session_id);
    });
}
