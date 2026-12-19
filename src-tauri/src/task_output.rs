//! Чтение хвоста лог-файла фонового процесса Claude.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};

/// Последние `max_bytes` файла как строка; битые байты UTF-8 заменяются.
/// Читаем с конца файла, чтобы гигантские логи не тянуть целиком.
pub fn read_tail(path: &str, max_bytes: u64) -> Result<String, String> {
    let mut file = File::open(path).map_err(|error| format!("Не удалось открыть лог: {error}"))?;
    let length = file.metadata().map_err(|error| error.to_string())?.len();
    let start = length.saturating_sub(max_bytes);
    if start > 0 {
        file.seek(SeekFrom::Start(start)).map_err(|error| error.to_string())?;
    }
    let mut bytes = Vec::with_capacity((length - start) as usize);
    file.read_to_end(&mut bytes).map_err(|error| error.to_string())?;
    let mut text = String::from_utf8_lossy(&bytes).into_owned();
    // Начали с середины строки - первая строка неполная, отбрасываем ее.
    if start > 0 {
        if let Some(newline) = text.find('\n') {
            text = text[newline + 1..].to_string();
        }
    }
    Ok(text)
}
