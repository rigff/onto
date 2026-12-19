//! Склейка частых дельт стрима Claude в один кадр события: каждая дельта
//! отдельным кадром - это сотни eval-вызовов IPC в секунду и лишняя работа
//! главного потока окна. Пачку закрывает таймер, предел размера или любое
//! другое событие потока - порядок событий для фронтенда сохраняется.

use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};

/// Окно склейки: дольше дельты не задерживаются, даже если поток замолчал.
const FLUSH_INTERVAL: Duration = Duration::from_millis(40);
/// Предел накопленного текста в пачке до принудительного сброса.
const FLUSH_BYTES: usize = 1024;

type EmitFn = dyn Fn(Value) + Send + Sync;

/// Копит дельты text/thinking/input_json и отдает их одним событием.
pub struct StreamBatcher {
    shared: Arc<Shared>,
}

struct Shared {
    state: Mutex<BatchState>,
    wake: Condvar,
    emit: Box<EmitFn>,
    interval: Duration,
}

struct BatchState {
    pending: Option<PendingBatch>,
    stop: bool,
}

struct PendingBatch {
    data: Value,
    field: &'static str,
    index: u64,
    deadline: Instant,
    bytes: usize,
}

impl StreamBatcher {
    /// Запускает таймер сброса; emit вызывается из потока чтения и таймера.
    pub fn new(emit: impl Fn(Value) + Send + Sync + 'static) -> Self {
        Self::with_interval(emit, FLUSH_INTERVAL)
    }

    fn with_interval(emit: impl Fn(Value) + Send + Sync + 'static, interval: Duration) -> Self {
        let shared = Arc::new(Shared {
            state: Mutex::new(BatchState { pending: None, stop: false }),
            wake: Condvar::new(),
            emit: Box::new(emit),
            interval,
        });
        let timer_shared = shared.clone();
        thread::spawn(move || run_flush_timer(timer_shared));
        Self { shared }
    }

    /// Принимает разобранную строку потока и решает, копить ее или отправить.
    pub fn push(&self, kind: &'static str, data: Value) {
        let now = Instant::now();
        let delta = delta_info(kind, &data);
        let mut state = self.lock();
        let expired = state
            .pending
            .as_ref()
            .is_some_and(|pending| now >= pending.deadline);
        let conflicts = match (state.pending.as_ref(), delta.as_ref()) {
            (Some(pending), Some((field, index, _))) => {
                pending.field != *field || pending.index != *index
            }
            (Some(_), None) => true,
            (None, _) => false,
        };
        if expired || conflicts {
            self.flush_pending(&mut state);
        }
        match delta {
            Some((field, index, bytes)) => {
                match state.pending.as_mut() {
                    Some(pending) => append_text(pending, &data, field),
                    None => {
                        state.pending = Some(PendingBatch {
                            data,
                            field,
                            index,
                            deadline: now + self.shared.interval,
                            bytes,
                        });
                        self.shared.wake.notify_all();
                    }
                }
                if state.pending.as_ref().is_some_and(|pending| pending.bytes >= FLUSH_BYTES) {
                    self.flush_pending(&mut state);
                }
            }
            None => (self.shared.emit)(frame(kind, data)),
        }
    }

    /// Конец потока: отдает накопленную пачку и останавливает таймер.
    pub fn finish(&self) {
        let mut state = self.lock();
        state.stop = true;
        self.flush_pending(&mut state);
        self.shared.wake.notify_all();
    }

    fn lock(&self) -> MutexGuard<'_, BatchState> {
        self.shared
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Сброс всегда под замком: таймер и поток чтения не переставят кадры.
    fn flush_pending(&self, state: &mut BatchState) {
        if let Some(pending) = state.pending.take() {
            (self.shared.emit)(frame("stream_event", pending.data));
        }
    }
}

impl Drop for StreamBatcher {
    fn drop(&mut self) {
        self.finish();
    }
}

fn run_flush_timer(shared: Arc<Shared>) {
    let mut state = shared
        .state
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    loop {
        if state.stop {
            return;
        }
        let deadline = match state.pending.as_ref() {
            Some(pending) => pending.deadline,
            None => {
                state = shared
                    .wake
                    .wait(state)
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                continue;
            }
        };
        let now = Instant::now();
        if now >= deadline {
            if let Some(pending) = state.pending.take() {
                (shared.emit)(frame("stream_event", pending.data));
            }
            continue;
        }
        let (next, _) = shared
            .wake
            .wait_timeout(state, deadline - now)
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state = next;
    }
}

/// Поле дельты, индекс блока и длина текста, если строку можно склеивать.
fn delta_info(kind: &str, data: &Value) -> Option<(&'static str, u64, usize)> {
    if kind != "stream_event" {
        return None;
    }
    let event = data.get("event")?;
    if event.get("type").and_then(Value::as_str) != Some("content_block_delta") {
        return None;
    }
    let delta = event.get("delta")?;
    let field = match delta.get("type").and_then(Value::as_str)? {
        "text_delta" => "text",
        "thinking_delta" => "thinking",
        "input_json_delta" => "partial_json",
        _ => return None,
    };
    let text = delta.get(field).and_then(Value::as_str)?;
    if text.is_empty() {
        return None;
    }
    let index = event.get("index").and_then(Value::as_u64).unwrap_or(0);
    Some((field, index, text.len()))
}

/// Дописывает текст новой дельты в накопленную пачку.
fn append_text(pending: &mut PendingBatch, data: &Value, field: &str) {
    let text = data
        .get("event")
        .and_then(|event| event.get("delta"))
        .and_then(|delta| delta.get(field))
        .and_then(Value::as_str);
    let target = pending
        .data
        .get_mut("event")
        .and_then(|event| event.get_mut("delta"))
        .and_then(|delta| delta.get_mut(field));
    if let (Some(text), Some(Value::String(target))) = (text, target) {
        target.push_str(text);
        pending.bytes += text.len();
    }
}

fn frame(kind: &str, data: Value) -> Value {
    json!({ "kind": kind, "data": data })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn collector_with_interval(interval: Duration) -> (StreamBatcher, Arc<Mutex<Vec<Value>>>) {
        let frames = Arc::new(Mutex::new(Vec::new()));
        let sink = frames.clone();
        let batcher = StreamBatcher::with_interval(
            move |frame| {
                sink.lock().unwrap().push(frame);
            },
            interval,
        );
        (batcher, frames)
    }

    fn long_interval() -> (StreamBatcher, Arc<Mutex<Vec<Value>>>) {
        collector_with_interval(Duration::from_secs(30))
    }

    fn text_delta(text: &str) -> Value {
        json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 0,
                "delta": { "type": "text_delta", "text": text }
            }
        })
    }

    fn thinking_delta(text: &str) -> Value {
        json!({
            "type": "stream_event",
            "event": {
                "type": "content_block_delta",
                "index": 0,
                "delta": { "type": "thinking_delta", "thinking": text }
            }
        })
    }

    fn assistant_event() -> Value {
        json!({ "type": "assistant" })
    }

    fn wait_for_frames(frames: &Arc<Mutex<Vec<Value>>>, count: usize) {
        let deadline = Instant::now() + Duration::from_millis(1000);
        while frames.lock().unwrap().len() < count {
            assert!(Instant::now() < deadline, "кадры не пришли вовремя");
            thread::sleep(Duration::from_millis(2));
        }
    }

    #[test]
    fn merges_consecutive_text_deltas_before_next_event() {
        let (batcher, frames) = long_interval();
        batcher.push("stream_event", text_delta("При"));
        batcher.push("stream_event", text_delta("вет"));
        batcher.push("stream_event", text_delta("!"));
        assert!(frames.lock().unwrap().is_empty());
        batcher.push("assistant", assistant_event());
        let frames = frames.lock().unwrap();
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0]["kind"], "stream_event");
        assert_eq!(frames[0]["data"]["event"]["delta"]["text"], "Привет!");
        assert_eq!(frames[1]["kind"], "assistant");
    }

    #[test]
    fn different_delta_kind_flushes_previous_batch() {
        let (batcher, frames) = long_interval();
        batcher.push("stream_event", text_delta("ответ"));
        batcher.push("stream_event", thinking_delta("думаю"));
        batcher.push("assistant", assistant_event());
        let frames = frames.lock().unwrap();
        assert_eq!(frames.len(), 3);
        assert_eq!(frames[0]["data"]["event"]["delta"]["text"], "ответ");
        assert_eq!(frames[1]["data"]["event"]["delta"]["thinking"], "думаю");
        assert_eq!(frames[2]["kind"], "assistant");
    }

    #[test]
    fn timer_flushes_batch_when_stream_pauses() {
        let (batcher, frames) = collector_with_interval(Duration::from_millis(15));
        batcher.push("stream_event", text_delta("а"));
        batcher.push("stream_event", text_delta("б"));
        wait_for_frames(&frames, 1);
        let frames = frames.lock().unwrap();
        assert_eq!(frames[0]["data"]["event"]["delta"]["text"], "аб");
    }

    #[test]
    fn size_limit_flushes_batch_without_waiting() {
        let (batcher, frames) = long_interval();
        let big = "я".repeat(FLUSH_BYTES);
        batcher.push("stream_event", text_delta(&big));
        assert_eq!(frames.lock().unwrap().len(), 1);
    }

    #[test]
    fn finish_flushes_pending_batch() {
        let (batcher, frames) = long_interval();
        batcher.push("stream_event", text_delta("хвост"));
        batcher.finish();
        let frames = frames.lock().unwrap();
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0]["data"]["event"]["delta"]["text"], "хвост");
    }
}
