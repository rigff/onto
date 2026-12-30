//! Жизненный цикл процессов Claude Code: по одному процессу на открытую вкладку.
//! Каждая сессия общается по протоколу stream-json через stdin/stdout.
//! События сессии уходят всем подключенным подписчикам: окну приложения и
//! веб-клиентам (телефон, другой компьютер).

use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::PathBuf;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::ipc::Channel;

use super::permissions::PendingPermissions;
use super::{process, protocol, stream_reader};
use crate::autonomy::AutonomyManager;
use crate::message_origins::MessageOrigins;
use crate::models::{ImageAttachment, LiveSessionInfo, MessageOrigin, SessionEvent};

/// Куда доставлять события сессии: оконный канал Tauri или WebSocket клиента.
pub trait SessionEventSink: Send + Sync {
    /// false - подписчик больше не принимает события, его пора убрать.
    fn send(&self, event: SessionEvent) -> bool;
}

/// Канал окна приложения как подписчик на события сессии.
pub struct ChannelEventSink {
    channel: Channel<SessionEvent>,
}

impl ChannelEventSink {
    pub fn new(channel: Channel<SessionEvent>) -> Self {
        Self { channel }
    }
}

impl SessionEventSink for ChannelEventSink {
    fn send(&self, event: SessionEvent) -> bool {
        // Отправка в перезагруженное окно может не дойти: такой подписчик
        // больше не нужен, при переподключении окно подпишется заново.
        self.channel.send(event).is_ok()
    }
}

/// Подписчики одной сессии: каждое событие получают все подключенные клиенты.
#[derive(Clone, Default)]
pub struct SessionEventBus {
    subscribers: Arc<Mutex<HashMap<String, Arc<dyn SessionEventSink>>>>,
}

impl SessionEventBus {
    pub fn new() -> Self {
        Self::default()
    }

    /// Подписывает клиента; повторная подписка с тем же id заменяет канал
    /// (например, после перезагрузки окна или переподключения WebSocket).
    pub fn subscribe(&self, subscriber_id: String, sink: Arc<dyn SessionEventSink>) {
        self.subscribers.lock().unwrap().insert(subscriber_id, sink);
    }

    /// Рассылает событие всем подписчикам; мертвые каналы отбрасываются.
    pub fn send(&self, event: SessionEvent) {
        let mut subscribers = self.subscribers.lock().unwrap();
        subscribers.retain(|_, sink| sink.send(event.clone()));
    }

    /// Отписывает клиента; возвращает, сколько подписчиков осталось.
    pub fn remove(&self, subscriber_id: &str) -> usize {
        let mut subscribers = self.subscribers.lock().unwrap();
        subscribers.remove(subscriber_id);
        subscribers.len()
    }

    pub fn is_empty(&self) -> bool {
        self.subscribers.lock().unwrap().is_empty()
    }
}

/// Отправленное пользователем сообщение, еще не подтвержденное эхом CLI.
/// CLI склеивает сообщения, пришедшие во время хода, в один user-кадр с
/// uuid последнего, поэтому храним блоки content каждого сообщения.
struct SentUserMessage {
    uuid: String,
    content: Vec<Value>,
    echoed: bool,
}

/// Очередь отправленных сообщений сессии: по эху CLI определяем, какие из
/// них обработаны и не осталось ли еще хода (для busy_since_ms).
#[derive(Default)]
struct PendingSends {
    messages: Vec<SentUserMessage>,
}

impl PendingSends {
    fn add(&mut self, uuid: String, content: Vec<Value>) {
        self.messages.push(SentUserMessage { uuid, content, echoed: false });
    }

    /// Разбирает replay-эхо: если content кадра склеен из нескольких
    /// отправленных подряд сообщений, возвращает их uuid и снимает пачку с
    /// ожидания. Одиночное эхо только помечается подтвержденным: CLI шлет
    /// его и для сообщений, которые вот-вот склеит со следующими.
    fn register_echo(&mut self, uuid: &str, content: &[Value]) -> Option<Vec<String>> {
        let index = self.messages.iter().rposition(|message| message.uuid == uuid)?;
        let mut continuous: Vec<Value> = Vec::new();
        let mut batch_start: Option<usize> = None;
        for start in (0..=index).rev() {
            let mut next = self.messages[start].content.clone();
            next.extend(continuous);
            continuous = next;
            if continuous == content {
                batch_start = Some(start);
            }
        }
        if let Some(start) = batch_start {
            if index > start {
                let batch = self.messages[start..=index]
                    .iter()
                    .map(|message| message.uuid.clone())
                    .collect();
                self.messages.drain(start..=index);
                return Some(batch);
            }
        }
        // Одиночное эхо (включая переписанный CLI ввод слеш-команды):
        // подтверждаем отправку, окончательно ее уберет result хода.
        if let Some(message) = self.messages.get_mut(index) {
            message.echoed = true;
        }
        None
    }

    /// Result закрыл ход: подтвержденные эхом сообщения больше не ждут.
    /// true - остались отправления, которые CLI еще обработает (очередь).
    fn finish_turn(&mut self) -> bool {
        self.messages.retain(|message| !message.echoed);
        !self.messages.is_empty()
    }
}

/// Живой процесс сессии: для управления хватает stdin и pid.
struct RunningSession {
    stdin: std::process::ChildStdin,
    pid: u32,
    /// Отправленные сообщения до подтверждения эхом CLI: по ним после
    /// перезагрузки окна понятно, идет ли еще ответ.
    pending_sends: PendingSends,
    /// Когда отправлен первый незавершенный ход (мс UNIX-эпохи); None - хода нет.
    busy_since_ms: Option<i64>,
    /// Процесс запущен с --allow-dangerously-skip-permissions.
    allow_bypass_permissions: bool,
    /// Процесс запущен со стражем правил безопасности автопилота (--settings).
    autonomy_guard: bool,
    /// Остановка запрошена приложением (перезапуск/закрытие вкладки):
    /// watcher выхода не шлет session_exited, чтобы не сбить новый процесс.
    stop_requested: Arc<AtomicBool>,
    /// Куда уходят события процесса.
    bus: SessionEventBus,
}

#[derive(Default)]
pub struct SessionProcessManager {
    sessions: Mutex<HashMap<String, RunningSession>>,
    /// Шины подписчиков по id сессии. Живут дольше процесса: вкладка,
    /// открытая до запуска сессии, дождется событий от любого клиента.
    buses: Mutex<HashMap<String, SessionEventBus>>,
    permissions: PendingPermissions,
    /// Откуда отправлены сообщения (uuid -> удаленное устройство).
    origins: Arc<MessageOrigins>,
    /// Автопилот сессий (ставится один раз при сборке контекста приложения).
    autonomy: OnceLock<Arc<AutonomyManager>>,
    /// Каталог данных приложения: сюда пишутся --mcp-config сессий (B9).
    state_dir: OnceLock<PathBuf>,
}

impl SessionProcessManager {
    /// Менеджер с общим хранилищем происхождения сообщений.
    pub fn with_origins(origins: Arc<MessageOrigins>) -> Self {
        Self { origins, ..Self::default() }
    }

    /// Подключает автопилот: события ходов и занятость контекста идут ему.
    pub fn set_autonomy(&self, autonomy: Arc<AutonomyManager>) {
        let _ = self.autonomy.set(autonomy);
    }

    /// Каталог данных приложения для файлов --mcp-config.
    pub fn set_state_dir(&self, dir: PathBuf) {
        let _ = self.state_dir.set(dir);
    }

    /// Автопилот, если он подключен (в тестах менеджера может не быть).
    pub fn autonomy(&self) -> Option<Arc<AutonomyManager>> {
        self.autonomy.get().cloned()
    }

    /// Идет ли сейчас ход сессии (есть незавершенное отправление).
    pub fn is_busy(&self, session_id: &str) -> bool {
        self.sessions
            .lock()
            .unwrap()
            .get(session_id)
            .is_some_and(|session| session.busy_since_ms.is_some())
    }

    /// Происхождение сообщения по uuid: эху из потока и истории нужно знать,
    /// с какого устройства оно пришло.
    pub fn origin_for(&self, uuid: &str) -> Option<MessageOrigin> {
        self.origins.get(uuid)
    }

    /// Шина сессии для подписчиков; создается по требованию.
    fn bus_for(&self, session_id: &str) -> SessionEventBus {
        self.buses
            .lock()
            .unwrap()
            .entry(session_id.to_string())
            .or_insert_with(SessionEventBus::new)
            .clone()
    }

    /// Вкладка клиента слушает события сессии, даже пока процесс не запущен:
    /// если сессию запустят с другого устройства, события придут и сюда.
    pub fn watch(&self, session_id: &str, subscriber_id: String, sink: Arc<dyn SessionEventSink>) {
        self.bus_for(session_id).subscribe(subscriber_id, sink);
    }

    /// Запускает процесс Claude либо подключает нового подписчика к уже
    /// живому процессу. Подписчик опознается по subscriber_id: повторная
    /// подписка тем же id заменяет прежний канал.
    pub fn start(
        self: &Arc<Self>,
        session_id: &str,
        cwd: &str,
        resume: bool,
        model: Option<&str>,
        allow_bypass_permissions: bool,
        autonomy_guard: bool,
        disabled_mcp_servers: &[String],
        allowed_mcp_servers: &[String],
        subscriber_id: String,
        sink: Arc<dyn SessionEventSink>,
    ) -> Result<(), String> {
        let existing_bus = {
            let sessions = self.sessions.lock().unwrap();
            sessions.get(session_id).map(|session| session.bus.clone())
        };
        if let Some(bus) = existing_bus {
            // Процесс уже запущен (например, окно перезагрузилось или
            // подключился второй клиент): подписываем его и повторяем
            // initialize-handshake, чтобы клиент снова получил каталог
            // команд и моделей.
            bus.subscribe(subscriber_id, sink);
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
        // Автопилот с правилами безопасности: страж запретов (git push и
        // прочее) подключается к процессу через --settings с PreToolUse-hook.
        if autonomy_guard {
            if let Some(settings_path) = self.autonomy().and_then(|autonomy| autonomy.ensure_guard_settings()) {
                args.push("--settings".into());
                args.push(settings_path);
            }
        }
        // Политика MCP сессии (B9): выключенные серверы исключаются из
        // запуска (строгий --mcp-config), разрешенные - без подтверждения.
        args.extend(crate::capabilities::mcp_cli_args(
            self.state_dir.get().map(PathBuf::as_path),
            session_id,
            cwd,
            disabled_mcp_servers,
            allowed_mcp_servers,
        ));

        let mut child = process::spawn_claude(cwd, &args)
            .map_err(|error| format!("Не удалось запустить claude: {error}"))?;

        let pid = child.id();
        let stdin = child.stdin.take().ok_or("Не удалось получить stdin процесса")?;
        let stdout = child.stdout.take().ok_or("Не удалось получить stdout процесса")?;
        let stderr = child.stderr.take().ok_or("Не удалось получить stderr процесса")?;

        let stop_requested = Arc::new(AtomicBool::new(false));
        // Шина могла уже родиться: вкладка слушала сессию до запуска процесса.
        let bus = self.bus_for(session_id);
        bus.subscribe(subscriber_id, sink);
        self.sessions.lock().unwrap().insert(
            session_id.to_string(),
            RunningSession {
                stdin,
                pid,
                pending_sends: PendingSends::default(),
                busy_since_ms: None,
                allow_bypass_permissions,
                autonomy_guard,
                stop_requested: stop_requested.clone(),
                bus: bus.clone(),
            },
        );

        // Стартовый handshake: ответ принесет каталог команд с описаниями.
        let initialize = protocol::initialize(&format!("initialize-{session_id}"));
        let _ = self.write_frame(session_id, &initialize);

        stream_reader::spawn_stdout_reader(Arc::clone(self), session_id.to_string(), stdout, bus.clone());
        stream_reader::spawn_stderr_reader(session_id.to_string(), stderr, bus.clone());
        spawn_exit_watcher(Arc::clone(self), session_id.to_string(), child, stop_requested, bus);
        Ok(())
    }

    /// Отправляет сообщение; origin - удаленное устройство-отправитель (None
    /// для окна на хосте). Метка запоминается до записи в stdin: эхо из
    /// потока может прийти сразу после кадра.
    pub fn send_message(
        &self,
        session_id: &str,
        uuid: &str,
        text: &str,
        images: &[ImageAttachment],
        origin: Option<MessageOrigin>,
    ) -> Result<(), String> {
        if let Some(origin) = origin.as_ref() {
            self.origins.record(uuid, origin.clone());
        }
        let frame = protocol::user_message(uuid, text, images);
        self.write_frame(session_id, &frame)?;
        self.mark_turn_sent(session_id, uuid, &frame);
        self.announce_message_sent(session_id, uuid, &frame, origin.as_ref());
        Ok(())
    }

    /// Сразу рассылает всем подписчикам принятое сообщение: остальные
    /// устройства не должны ждать эха CLI, которое приходит только когда
    /// очередь дойдет до сообщения. Слеш-команды и служебные тексты не
    /// рассылаем: у них свой разбор эха и служебных уведомлений.
    fn announce_message_sent(
        &self,
        session_id: &str,
        uuid: &str,
        frame: &Value,
        origin: Option<&MessageOrigin>,
    ) {
        if !is_plain_user_message(frame) {
            return;
        }
        let mut data = json!({
            "type": "user",
            "uuid": uuid,
            "accepted": true,
            "message": frame.get("message").cloned().unwrap_or(Value::Null),
        });
        if let (Some(object), Some(origin)) = (data.as_object_mut(), origin) {
            if let Ok(value) = serde_json::to_value(origin) {
                object.insert("origin".to_string(), value);
            }
        }
        let payload = json!({ "kind": "user", "data": data });
        self.bus_for(session_id)
            .send(SessionEvent { session_id: session_id.to_string(), payload });
    }

    /// Отмечает отправленный ход: результат придет отдельным событием.
    fn mark_turn_sent(&self, session_id: &str, uuid: &str, frame: &Value) {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.get_mut(session_id) {
            if session.busy_since_ms.is_none() {
                session.busy_since_ms = Some(now_millis());
            }
            let content = frame
                .get("message")
                .and_then(|message| message.get("content"))
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            session.pending_sends.add(uuid.to_string(), content);
        }
    }

    /// Результат хода пришел из потока. CLI может склеить несколько
    /// сообщений очереди в один ход: ход закрыт, когда не осталось
    /// отправлений без replay-эха. true - ход еще идет (очередь впереди).
    pub fn mark_turn_finished(&self, session_id: &str) -> bool {
        let mut sessions = self.sessions.lock().unwrap();
        if let Some(session) = sessions.get_mut(session_id) {
            let queued_ahead = session.pending_sends.finish_turn();
            session.busy_since_ms = if queued_ahead { Some(now_millis()) } else { None };
            return queued_ahead;
        }
        false
    }

    /// Узнает в replay-эхе пользователя склейку очереди CLI: кадр несет
    /// content всех склеенных сообщений, а uuid - последнего. Помечает кадр
    /// полем batchUuids, чтобы фронтенд показал один общий пузырь вместо
    /// отдельных эхо-копий на разных устройствах.
    pub fn register_user_echo(&self, session_id: &str, parsed: &mut Value) {
        if parsed.get("type").and_then(Value::as_str) != Some("user")
            || parsed.get("isReplay").and_then(Value::as_bool) != Some(true)
        {
            return;
        }
        let Some(uuid) = parsed.get("uuid").and_then(Value::as_str).map(str::to_string) else {
            return;
        };
        let content = parsed
            .get("message")
            .and_then(|message| message.get("content"))
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let batch = {
            let mut sessions = self.sessions.lock().unwrap();
            let Some(session) = sessions.get_mut(session_id) else { return };
            session.pending_sends.register_echo(&uuid, &content)
        };
        if let (Some(batch), Some(object)) = (batch, parsed.as_object_mut()) {
            if let Ok(value) = serde_json::to_value(batch) {
                object.insert("batchUuids".to_string(), value);
            }
        }
    }

    /// Есть ли у сессии живой процесс Claude.
    pub fn is_live(&self, session_id: &str) -> bool {
        self.sessions.lock().unwrap().contains_key(session_id)
    }

    /// Отправляет служебную слеш-команду CLI (например, /rename) из интерфейса.
    pub fn send_slash_command(&self, session_id: &str, command: &str) -> Result<(), String> {
        let uuid = new_command_uuid();
        self.send_message(session_id, &uuid, command, &[], None)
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
                autonomy_guard: session.autonomy_guard,
            })
            .collect();
        live.sort_by(|left, right| left.session_id.cmp(&right.session_id));
        live
    }

    /// Allow передает исходный ввод инструмента; Deny не прерывает ход.
    pub fn answer_permission(
        &self,
        session_id: &str,
        allow: bool,
        expected_request_id: Option<&str>,
    ) -> Result<(), String> {
        let frame = self.permissions.answer(session_id, allow, expected_request_id)?;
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

    /// Отписывает клиента от сессии, не останавливая процесс: закрытие
    /// вкладки не равно остановке сессии. Пустая шина неживой сессии
    /// удаляется, у живой остается до завершения процесса.
    pub fn unwatch(&self, session_id: &str, subscriber_id: &str) {
        let live = self.sessions.lock().unwrap().contains_key(session_id);
        let mut buses = self.buses.lock().unwrap();
        let Some(bus) = buses.get(session_id) else {
            return;
        };
        let remaining = bus.remove(subscriber_id);
        if remaining == 0 && !live {
            buses.remove(session_id);
        }
    }

    /// Останавливает процесс сессии независимо от подписчиков: удаление
    /// транскрипта не должно оставить процесс, пишущий в удаленный файл.
    /// Watcher выхода сам уберет сессию и разошлет session_exited.
    pub fn stop_process(&self, session_id: &str) {
        let pid = self
            .sessions
            .lock()
            .unwrap()
            .get(session_id)
            .map(|session| session.pid);
        if let Some(pid) = pid {
            process::kill_process_tree(pid);
        }
    }

    /// Отписывает клиента от сессии и останавливает процесс, только если
    /// подписчиков не осталось: явная остановка (перезапуск режима,
    /// удаление сессии). Для неживой сессии это просто отписка.
    pub fn stop(&self, session_id: &str, subscriber_id: &str) -> Result<(), String> {
        let live = self.sessions.lock().unwrap().contains_key(session_id);
        let remaining = {
            let mut buses = self.buses.lock().unwrap();
            let Some(bus) = buses.get(session_id) else {
                return if live { Err("Сессия не запущена".to_string()) } else { Ok(()) };
            };
            let remaining = bus.remove(subscriber_id);
            // Пустую шину неживой сессии слушать больше некому.
            if remaining == 0 && !live {
                buses.remove(session_id);
            }
            remaining
        };
        if !live || remaining > 0 {
            return Ok(());
        }
        let stopped_pid = {
            let mut sessions = self.sessions.lock().unwrap();
            let Some(session) = sessions.remove(session_id) else {
                return Ok(());
            };
            // Пометка до kill: watcher выхода не должен прислать session_exited,
            // иначе перезапуск сессии (режим без подтверждений) получит событие
            // выхода уже после старта нового процесса и сбросит его состояние.
            session.stop_requested.store(true, Ordering::Release);
            session.pid
        };
        process::kill_process_tree(stopped_pid);
        // Подписчиков не осталось: пустую шину тоже убираем, если за это
        // время никто не успел подписаться заново.
        let mut buses = self.buses.lock().unwrap();
        if buses.get(session_id).is_some_and(SessionEventBus::is_empty) {
            buses.remove(session_id);
        }
        Ok(())
    }

    /// Отписывает клиента от всех сессий (у него оборвался WebSocket):
    /// процессы остаются живыми, их можно снова подхватить по live_sessions.
    pub fn detach_client(&self, subscriber_id: &str) {
        let live_ids: HashSet<String> = self.sessions.lock().unwrap().keys().cloned().collect();
        let mut buses = self.buses.lock().unwrap();
        buses.retain(|session_id, bus| {
            bus.remove(subscriber_id);
            // Пустые шины неживых сессий закрытых вкладок больше не нужны.
            !bus.is_empty() || live_ids.contains(session_id)
        });
    }

    /// Убивает все живые процессы: вызывается при выходе из приложения,
    /// чтобы осиротевшие claude не продолжали писать в транскрипты.
    pub fn stop_all(&self) {
        let ids: Vec<String> = self.sessions.lock().unwrap().keys().cloned().collect();
        for id in ids {
            let stopped_pid = {
                let mut sessions = self.sessions.lock().unwrap();
                let Some(session) = sessions.remove(&id) else {
                    continue;
                };
                session.stop_requested.store(true, Ordering::Release);
                session.pid
            };
            process::kill_process_tree(stopped_pid);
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

/// Обычное сообщение пользователя (текст и/или картинки), а не слеш-команда
/// и не служебный контекст в угловых скобках: только такие рассылаются
/// остальным устройствам сразу при отправке.
fn is_plain_user_message(frame: &Value) -> bool {
    let Some(blocks) = frame
        .get("message")
        .and_then(|message| message.get("content"))
        .and_then(Value::as_array)
    else {
        return false;
    };
    let mut text = String::new();
    let mut has_image = false;
    for block in blocks {
        match block.get("type").and_then(Value::as_str) {
            Some("text") => text.push_str(block.get("text").and_then(Value::as_str).unwrap_or_default()),
            Some("image") => has_image = true,
            _ => {}
        }
    }
    if text.is_empty() && !has_image {
        return false;
    }
    let trimmed = text.trim_start();
    !trimmed.starts_with('/') && !trimmed.starts_with('<')
}

/// UUID для служебной команды интерфейса: тем же путем, что и сообщения.
fn new_command_uuid() -> String {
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

fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or(0)
}

/// Ждет завершения процесса и убирает сессию из реестра; все подписчики
/// узнают об этом из события session_exited (кроме намеренной остановки).
fn spawn_exit_watcher(
    manager: Arc<SessionProcessManager>,
    session_id: String,
    mut child: Child,
    stop_requested: Arc<AtomicBool>,
    bus: SessionEventBus,
) {
    thread::spawn(move || {
        let code = child.wait().ok().and_then(|status| status.code());
        if !stop_requested.load(Ordering::Acquire) {
            bus.send(SessionEvent {
                session_id: session_id.clone(),
                payload: serde_json::json!({ "kind": "session_exited", "code": code }),
            });
        }
        manager.sessions.lock().unwrap().remove(&session_id);
        manager.permissions.forget(&session_id);
        // Процесс умер (в том числе при намеренной остановке): активный
        // автопилот встает на паузу, продолжать больше некому.
        if let Some(autonomy) = manager.autonomy() {
            autonomy.on_session_exited(&session_id);
        }
        // Процесс завершился: пустая шина закрытой вкладки больше не нужна.
        let mut buses = manager.buses.lock().unwrap();
        if buses.get(&session_id).is_some_and(SessionEventBus::is_empty) {
            buses.remove(&session_id);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicUsize;

    /// Подписчик, считающий доставленные события.
    struct CountingSink {
        delivered: Arc<AtomicUsize>,
    }

    impl SessionEventSink for CountingSink {
        fn send(&self, _event: SessionEvent) -> bool {
            self.delivered.fetch_add(1, Ordering::AcqRel);
            true
        }
    }

    /// Подписчик с оборванным каналом: любая отправка возвращает отказ.
    struct DeadSink;

    impl SessionEventSink for DeadSink {
        fn send(&self, _event: SessionEvent) -> bool {
            false
        }
    }

    fn counting_sink() -> (Arc<CountingSink>, Arc<AtomicUsize>) {
        let delivered = Arc::new(AtomicUsize::new(0));
        (Arc::new(CountingSink { delivered: delivered.clone() }), delivered)
    }

    fn test_event(session_id: &str) -> SessionEvent {
        SessionEvent {
            session_id: session_id.to_string(),
            payload: serde_json::json!({ "kind": "test" }),
        }
    }

    #[test]
    fn bus_delivers_events_to_every_subscriber() {
        let bus = SessionEventBus::new();
        let (window, window_count) = counting_sink();
        let (phone, phone_count) = counting_sink();
        bus.subscribe("tauri:main".to_string(), window);
        bus.subscribe("ws:abc".to_string(), phone);
        bus.send(test_event("session-1"));
        assert_eq!(window_count.load(Ordering::Acquire), 1);
        assert_eq!(phone_count.load(Ordering::Acquire), 1);
    }

    #[test]
    fn resubscribe_with_same_id_replaces_channel() {
        let bus = SessionEventBus::new();
        let (old, old_count) = counting_sink();
        let (new, new_count) = counting_sink();
        bus.subscribe("tauri:main".to_string(), old);
        bus.subscribe("tauri:main".to_string(), new);
        bus.send(test_event("session-1"));
        assert_eq!(old_count.load(Ordering::Acquire), 0);
        assert_eq!(new_count.load(Ordering::Acquire), 1);
    }

    #[test]
    fn dead_subscriber_is_dropped_and_others_still_receive() {
        let bus = SessionEventBus::new();
        let (alive, alive_count) = counting_sink();
        bus.subscribe("ws:dead".to_string(), Arc::new(DeadSink));
        bus.subscribe("ws:alive".to_string(), alive);
        bus.send(test_event("session-1"));
        bus.send(test_event("session-1"));
        assert_eq!(alive_count.load(Ordering::Acquire), 2);
        assert_eq!(bus.subscribers.lock().unwrap().len(), 1);
    }

    #[test]
    fn remove_reports_how_many_subscribers_remain() {
        let bus = SessionEventBus::new();
        let (first, _) = counting_sink();
        let (second, _) = counting_sink();
        bus.subscribe("ws:first".to_string(), first);
        bus.subscribe("ws:second".to_string(), second);
        assert_eq!(bus.remove("ws:first"), 1);
        assert_eq!(bus.remove("ws:second"), 0);
        // Повторное снятие уже убранного подписчика ничего не ломает.
        assert_eq!(bus.remove("ws:second"), 0);
    }

    #[test]
    fn watch_delivers_events_without_running_process() {
        let manager = SessionProcessManager::default();
        let (sink, delivered) = counting_sink();
        manager.watch("session-1", "ws:phone".to_string(), sink);
        // Процесс запустил другой клиент: событие уходит и наблюдателю.
        manager.bus_for("session-1").send(test_event("session-1"));
        assert_eq!(delivered.load(Ordering::Acquire), 1);
    }

    #[test]
    fn stop_on_idle_session_only_unsubscribes() {
        let manager = SessionProcessManager::default();
        let (sink, delivered) = counting_sink();
        manager.watch("session-1", "ws:a".to_string(), sink);
        let bus = manager.bus_for("session-1");
        assert!(manager.stop("session-1", "ws:a").is_ok());
        bus.send(test_event("session-1"));
        assert_eq!(delivered.load(Ordering::Acquire), 0);
        // Шина неживой сессии без подписчиков не копится в памяти.
        assert!(!manager.buses.lock().unwrap().contains_key("session-1"));
    }

    #[test]
    fn unwatch_on_idle_session_only_unsubscribes_and_cleans_bus() {
        let manager = SessionProcessManager::default();
        let (sink, delivered) = counting_sink();
        manager.watch("session-1", "ws:a".to_string(), sink);
        let bus = manager.bus_for("session-1");
        manager.unwatch("session-1", "ws:a");
        bus.send(test_event("session-1"));
        assert_eq!(delivered.load(Ordering::Acquire), 0);
        assert!(!manager.buses.lock().unwrap().contains_key("session-1"));
        // Повторная отписка уже без шины ничего не ломает.
        manager.unwatch("session-1", "ws:a");
    }

    #[test]
    fn detach_client_drops_its_idle_buses_and_keeps_other_watchers() {
        let manager = SessionProcessManager::default();
        let (sink_phone, phone_count) = counting_sink();
        let (sink_desktop, desktop_count) = counting_sink();
        manager.watch("session-1", "ws:phone".to_string(), sink_phone);
        manager.watch("session-1", "tauri:main".to_string(), sink_desktop);
        manager.watch("session-2", "ws:phone".to_string(), Arc::new(DeadSink));
        manager.detach_client("ws:phone");
        manager.bus_for("session-1").send(test_event("session-1"));
        assert_eq!(desktop_count.load(Ordering::Acquire), 1);
        assert_eq!(phone_count.load(Ordering::Acquire), 0);
        let buses = manager.buses.lock().unwrap();
        assert!(buses.contains_key("session-1"));
        assert!(!buses.contains_key("session-2"));
    }

    fn text_content(text: &str) -> Vec<Value> {
        vec![serde_json::json!({ "type": "text", "text": text })]
    }

    #[test]
    fn coalesced_replay_echo_returns_batch_and_clears_pending() {
        let mut pending = PendingSends::default();
        pending.add("a".into(), text_content("a"));
        pending.add("b".into(), text_content("b"));
        pending.add("c".into(), text_content("c"));
        // Одиночные эхо первых двух приходят раньше склеенного кадра.
        assert_eq!(pending.register_echo("a", &text_content("a")), None);
        assert_eq!(pending.register_echo("b", &text_content("b")), None);
        let combined = [
            serde_json::json!({ "type": "text", "text": "a" }),
            serde_json::json!({ "type": "text", "text": "b" }),
            serde_json::json!({ "type": "text", "text": "c" }),
        ];
        assert_eq!(
            pending.register_echo("c", &combined),
            Some(vec!["a".to_string(), "b".to_string(), "c".to_string()])
        );
        assert!(!pending.finish_turn());
    }

    #[test]
    fn queued_messages_keep_turn_busy_until_their_batch_finishes() {
        let mut pending = PendingSends::default();
        pending.add("first".into(), text_content("first"));
        assert_eq!(pending.register_echo("first", &text_content("first")), None);
        pending.add("q".into(), text_content("q"));
        // Result первого хода пришел до эха очереди: ход еще впереди.
        assert!(pending.finish_turn());
        assert_eq!(pending.register_echo("q", &text_content("q")), None);
        assert!(!pending.finish_turn());
    }

    #[test]
    fn rewritten_slash_command_echo_still_confirms_send() {
        let mut pending = PendingSends::default();
        pending.add("cmd".into(), text_content("/context"));
        let rewritten = text_content("<command-name>/context</command-name>");
        assert_eq!(pending.register_echo("cmd", &rewritten), None);
        assert!(!pending.finish_turn());
    }

    #[test]
    fn only_plain_messages_are_announced_immediately() {
        let plain = protocol::user_message("u-1", "Привет", &[]);
        assert!(is_plain_user_message(&plain));
        let command = protocol::user_message("u-2", "/model sonnet", &[]);
        assert!(!is_plain_user_message(&command));
        let service = protocol::user_message("u-3", "<shell-command>ls</shell-command>", &[]);
        assert!(!is_plain_user_message(&service));
        let image_only = protocol::user_message(
            "u-4",
            "",
            &[ImageAttachment { media_type: "image/png".into(), data: "AAAA".into() }],
        );
        assert!(is_plain_user_message(&image_only));
    }

    #[test]
    fn accepted_message_reaches_all_devices_with_origin() {
        struct CollectSink(Arc<Mutex<Vec<Value>>>);
        impl SessionEventSink for CollectSink {
            fn send(&self, event: SessionEvent) -> bool {
                self.0.lock().unwrap().push(event.payload);
                true
            }
        }
        let manager = SessionProcessManager::default();
        let payloads = Arc::new(Mutex::new(Vec::new()));
        manager.watch("session-1", "tauri:main".into(), Arc::new(CollectSink(payloads.clone())));
        let frame = protocol::user_message("u-1", "Привет с телефона", &[]);
        let origin = MessageOrigin { ip: "192.168.0.5".into(), user_agent: "Chrome".into() };
        manager.announce_message_sent("session-1", "u-1", &frame, Some(&origin));
        let delivered = payloads.lock().unwrap();
        assert_eq!(delivered.len(), 1);
        assert_eq!(delivered[0]["kind"], "user");
        assert_eq!(delivered[0]["data"]["accepted"], true);
        assert_eq!(delivered[0]["data"]["uuid"], "u-1");
        assert_eq!(delivered[0]["data"]["origin"]["ip"], "192.168.0.5");
        assert_eq!(delivered[0]["data"]["message"]["content"][0]["text"], "Привет с телефона");
    }
}
