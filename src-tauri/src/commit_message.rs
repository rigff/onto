//! Сообщение коммита от модели: одноразовый headless-запуск claude без
//! инструментов, с потоковыми дельтами текста и оценкой токенов.

use std::io::{BufRead, BufReader, Read, Write};
use std::thread;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::claude::process;

/// Запрос генерации: каталог, модель (значение --model) и готовый промпт.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageRequest {
    pub cwd: String,
    #[serde(default)]
    pub model: Option<String>,
    pub prompt: String,
}

/// Событие генерации для окна: кусок текста или число выходных токенов.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitMessageEvent {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub output_tokens: Option<u64>,
}

impl CommitMessageEvent {
    fn delta(text: String) -> Self {
        Self { delta: Some(text), output_tokens: None }
    }

    fn tokens(count: u64) -> Self {
        Self { delta: None, output_tokens: Some(count) }
    }
}

/// Разобранная строка потока claude.
#[derive(Debug, PartialEq)]
enum StreamLine {
    Delta(String),
    OutputTokens(u64),
    AssistantText(String),
    Result { text: String, is_error: bool },
    Ignore,
}

fn parse_stream_line(line: &str) -> StreamLine {
    let Ok(value) = serde_json::from_str::<Value>(line) else {
        return StreamLine::Ignore;
    };
    match value.get("type").and_then(Value::as_str) {
        Some("stream_event") => parse_stream_event(value.get("event")),
        Some("assistant") => StreamLine::AssistantText(assistant_text(&value)),
        Some("result") => StreamLine::Result {
            text: value.get("result").and_then(Value::as_str).unwrap_or_default().to_string(),
            is_error: value.get("is_error").and_then(Value::as_bool).unwrap_or(false),
        },
        _ => StreamLine::Ignore,
    }
}

fn parse_stream_event(event: Option<&Value>) -> StreamLine {
    let Some(event) = event else {
        return StreamLine::Ignore;
    };
    match event.get("type").and_then(Value::as_str) {
        Some("content_block_delta") => {
            let text = event
                .get("delta")
                .and_then(|delta| delta.get("text"))
                .and_then(Value::as_str);
            match text {
                Some(text) if !text.is_empty() => StreamLine::Delta(text.to_string()),
                _ => StreamLine::Ignore,
            }
        }
        Some("message_delta") => {
            let tokens = event.pointer("/usage/output_tokens").and_then(Value::as_u64);
            match tokens {
                Some(count) if count > 0 => StreamLine::OutputTokens(count),
                _ => StreamLine::Ignore,
            }
        }
        _ => StreamLine::Ignore,
    }
}

fn assistant_text(value: &Value) -> String {
    let mut text = String::new();
    if let Some(blocks) = value.pointer("/message/content").and_then(Value::as_array) {
        for block in blocks {
            if block.get("type").and_then(Value::as_str) == Some("text") {
                if let Some(part) = block.get("text").and_then(Value::as_str) {
                    text.push_str(part);
                }
            }
        }
    }
    text
}

fn claude_args(model: Option<&str>) -> Vec<String> {
    let mut args: Vec<String> = vec![
        "-p".into(),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--include-partial-messages".into(),
        "--no-session-persistence".into(),
        "--tools".into(),
        String::new(),
    ];
    if let Some(model) = model.map(str::trim).filter(|value| !value.is_empty()) {
        args.push("--model".into());
        args.push(model.to_string());
    }
    args
}

/// Служебная разметка вызова инструментов (DeepSeek DSML, XML-вызовы):
/// модель с отключенными инструментами иногда все равно пытается вызвать
/// Bash текстом - такой ответ нельзя показывать как сообщение коммита.
pub fn looks_like_tool_call(text: &str) -> bool {
    let lower = text.to_lowercase();
    ["dsml", "<|", "<｜", "｜>", "<function_calls", "<invoke", "<parameter", "antml:"]
        .iter()
        .any(|marker| lower.contains(marker))
}

/// Запускает claude -p без инструментов и возвращает текст сообщения.
/// Дельта текста и токены уходят в on_event по мере прихода.
pub fn generate(
    request: &CommitMessageRequest,
    mut on_event: impl FnMut(CommitMessageEvent),
) -> Result<String, String> {
    let args = claude_args(request.model.as_deref());
    let mut child = process::spawn_claude(&request.cwd, &args)
        .map_err(|error| format!("Не удалось запустить claude: {error}"))?;
    let mut stdin = child.stdin.take().ok_or("Не удалось получить stdin процесса")?;
    if let Err(error) = stdin.write_all(request.prompt.as_bytes()) {
        let _ = child.kill();
        return Err(format!("Не удалось передать запрос модели: {error}"));
    }
    drop(stdin);
    let stdout = child.stdout.take().ok_or("Не удалось получить stdout процесса")?;
    let stderr = child.stderr.take().ok_or("Не удалось получить stderr процесса")?;
    let stderr_thread = thread::spawn(move || {
        let mut text = String::new();
        let mut stream = stderr;
        let _ = stream.read_to_string(&mut text);
        text
    });
    let mut streamed = String::new();
    let mut assistant = String::new();
    let mut result_text = String::new();
    let mut result_error: Option<String> = None;
    let mut suppressed = false;
    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        match parse_stream_line(&line) {
            StreamLine::Delta(text) => {
                streamed.push_str(&text);
                if looks_like_tool_call(&streamed) {
                    suppressed = true;
                }
                // Разметку вызова инструмента в поле не транслируем.
                if !suppressed {
                    on_event(CommitMessageEvent::delta(text));
                }
            }
            StreamLine::OutputTokens(count) => on_event(CommitMessageEvent::tokens(count)),
            StreamLine::AssistantText(text) => {
                if !text.trim().is_empty() {
                    assistant = text;
                }
            }
            StreamLine::Result { text, is_error } => {
                if is_error {
                    result_error = Some(text);
                } else {
                    result_text = text;
                }
            }
            StreamLine::Ignore => {}
        }
    }
    let status = child
        .wait()
        .map_err(|error| format!("Процесс claude завершился с ошибкой: {error}"))?;
    let stderr_text = stderr_thread.join().unwrap_or_default();
    if let Some(error) = result_error.filter(|text| !text.trim().is_empty()) {
        return Err(error);
    }
    let final_text = if !streamed.trim().is_empty() {
        streamed
    } else if !result_text.trim().is_empty() {
        result_text
    } else {
        assistant
    };
    if !status.success() && final_text.trim().is_empty() {
        let detail = stderr_text.trim();
        return Err(if detail.is_empty() {
            format!("claude завершился с кодом {:?}", status.code())
        } else {
            detail.to_string()
        });
    }
    if looks_like_tool_call(&final_text) {
        return Err(
            "Модель попыталась вызвать инструмент вместо текста. Попробуйте еще раз или напишите сообщение вручную"
                .to_string(),
        );
    }
    let trimmed = final_text.trim().to_string();
    if trimmed.is_empty() {
        return Err("Модель не вернула сообщение коммита".to_string());
    }
    Ok(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_text_delta_from_stream_event() {
        let line = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Покажи"}}}"#;
        assert_eq!(parse_stream_line(line), StreamLine::Delta("Покажи".to_string()));
    }

    #[test]
    fn extracts_output_tokens_from_message_delta() {
        let line = r#"{"type":"stream_event","event":{"type":"message_delta","usage":{"output_tokens":42}}}"#;
        assert_eq!(parse_stream_line(line), StreamLine::OutputTokens(42));
    }

    #[test]
    fn reads_result_error_and_success() {
        let failed = r#"{"type":"result","is_error":true,"result":"Invalid API key"}"#;
        assert_eq!(
            parse_stream_line(failed),
            StreamLine::Result { text: "Invalid API key".to_string(), is_error: true }
        );
        let ok = r#"{"type":"result","is_error":false,"result":"Готово"}"#;
        assert_eq!(
            parse_stream_line(ok),
            StreamLine::Result { text: "Готово".to_string(), is_error: false }
        );
    }

    #[test]
    fn collects_assistant_text_blocks() {
        let line = r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Сборка"},{"type":"text","text":" и тесты"}]}}"#;
        assert_eq!(parse_stream_line(line), StreamLine::AssistantText("Сборка и тесты".to_string()));
    }

    #[test]
    fn detects_tool_call_markup() {
        let dsml = r#"<｜DSML｜function_calls><｜DSML｜invoke name="Bash"><｜DSML｜parameter name="command">git diff</｜DSML｜parameter>"#;
        assert!(looks_like_tool_call(dsml));
        assert!(looks_like_tool_call("<function_calls><invoke name=\"Bash\">"));
        assert!(!looks_like_tool_call("Исправить сборку панели git"));
        assert!(!looks_like_tool_call("feat: добавить кнопку в шапку <button>"));
    }

    #[test]
    fn builds_args_without_tools_and_with_model() {
        let args = claude_args(Some("sonnet"));
        assert!(args.windows(2).any(|pair| pair[0] == "--tools" && pair[1].is_empty()));
        assert!(args.windows(2).any(|pair| pair[0] == "--model" && pair[1] == "sonnet"));
        assert!(args.iter().any(|arg| arg == "--no-session-persistence"));
        assert!(!claude_args(None).iter().any(|arg| arg == "--model"));
    }
}
