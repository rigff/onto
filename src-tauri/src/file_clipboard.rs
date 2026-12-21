//! Копирование выбранных файлов в системный буфер обмена как списка файлов:
//! вставка в Telegram, Проводник, Finder и другие приложения.

use serde::Serialize;
use std::path::PathBuf;
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use std::io::Write;
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
use std::process::{Command, Stdio};
#[cfg(target_os = "macos")]
use std::process::Command;

/// Итог копирования: сколько файлов легло в буфер и какие пути не найдены.
#[derive(Debug, Serialize)]
pub struct CopiedFilesResult {
    pub copied: usize,
    pub missing: Vec<String>,
}

/// Кладет существующие файлы в буфер обмена; несуществующие возвращает в missing.
pub fn copy_files_to_clipboard(paths: Vec<String>) -> Result<CopiedFilesResult, String> {
    let mut files: Vec<PathBuf> = Vec::new();
    let mut missing: Vec<String> = Vec::new();
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let path = PathBuf::from(trimmed);
        if path.is_file() {
            files.push(path);
        } else if !missing.iter().any(|item| item == trimmed) {
            missing.push(trimmed.to_string());
        }
    }
    if files.is_empty() {
        if missing.is_empty() {
            return Err("Файлы не выбраны".to_string());
        }
        return Err(format!("Файлы не найдены: {}", missing_label(&missing)));
    }
    copy_files(&files)?;
    Ok(CopiedFilesResult {
        copied: files.len(),
        missing,
    })
}

/// Короткие имена пропущенных файлов для сообщения об ошибке.
fn missing_label(missing: &[String]) -> String {
    let names: Vec<&str> = missing
        .iter()
        .map(|path| path.rsplit(['\\', '/']).next().unwrap_or(path.as_str()))
        .collect();
    let mut label = names.iter().take(3).copied().collect::<Vec<_>>().join(", ");
    if names.len() > 3 {
        label.push_str(&format!(" и еще {}", names.len() - 3));
    }
    label
}

#[cfg(windows)]
fn copy_files(files: &[PathBuf]) -> Result<(), String> {
    windows_clipboard::set_file_list(files)
}

#[cfg(target_os = "macos")]
fn copy_files(files: &[PathBuf]) -> Result<(), String> {
    let items: Vec<String> = files
        .iter()
        .map(|path| format!("POSIX file \"{}\"", escape_applescript(&path.to_string_lossy())))
        .collect();
    let script = if items.len() == 1 {
        format!("set the clipboard to {}", items[0])
    } else {
        format!("set the clipboard to {{{}}}", items.join(", "))
    };
    let output = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .output()
        .map_err(|error| format!("Не удалось обратиться к буферу обмена: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err("Не удалось положить файлы в буфер обмена".to_string())
    }
}

#[cfg(target_os = "macos")]
fn escape_applescript(text: &str) -> String {
    text.replace('\\', "\\\\").replace('"', "\\\"")
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn copy_files(files: &[PathBuf]) -> Result<(), String> {
    // Wayland/X11: пробуем wl-copy или xclip с text/uri-list.
    let mut uris = String::new();
    for file in files {
        uris.push_str("file://");
        uris.push_str(&file.to_string_lossy());
        uris.push('\n');
    }
    for (program, args) in [
        ("wl-copy", vec!["--type", "text/uri-list"]),
        ("xclip", vec!["-selection", "clipboard", "-t", "text/uri-list"]),
    ] {
        let Ok(mut child) = Command::new(program)
            .args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
        else {
            continue;
        };
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(uris.as_bytes());
        }
        if child.wait().is_ok_and(|status| status.success()) {
            return Ok(());
        }
    }
    Err("Копирование файлов не поддержано в этой среде".to_string())
}

#[cfg(windows)]
mod windows_clipboard {
    use std::ffi::c_void;
    use std::path::PathBuf;

    type Handle = *mut c_void;
    const CF_HDROP: u32 = 15;
    const GMEM_MOVEABLE: u32 = 0x0002;

    #[repr(C)]
    struct DropFiles {
        p_files: u32,
        pt_x: i32,
        pt_y: i32,
        f_nc: i32,
        f_wide: i32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(owner: *mut c_void) -> i32;
        fn EmptyClipboard() -> i32;
        fn CloseClipboard() -> i32;
        fn SetClipboardData(format: u32, memory: Handle) -> Handle;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GlobalAlloc(flags: u32, bytes: usize) -> Handle;
        fn GlobalLock(memory: Handle) -> *mut c_void;
        fn GlobalUnlock(memory: Handle) -> i32;
        fn GlobalFree(memory: Handle) -> Handle;
    }

    pub fn set_file_list(files: &[PathBuf]) -> Result<(), String> {
        let payload = drop_list_payload(files);
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) == 0 {
                return Err("Не удалось открыть буфер обмена".to_string());
            }
            let result = set_data(&payload);
            CloseClipboard();
            result
        }
    }

    /// DROPFILES + список путей UTF-16 через нули и общий двойной ноль.
    fn drop_list_payload(files: &[PathBuf]) -> Vec<u8> {
        let mut wide: Vec<u16> = Vec::new();
        for file in files {
            let resolved = file.canonicalize().unwrap_or_else(|_| file.clone());
            let text = resolved.to_string_lossy();
            let native = text.strip_prefix(r"\\?\").unwrap_or(&text);
            wide.extend(native.encode_utf16());
            wide.push(0);
        }
        wide.push(0);
        let header = DropFiles {
            p_files: std::mem::size_of::<DropFiles>() as u32,
            pt_x: 0,
            pt_y: 0,
            f_nc: 0,
            f_wide: 1,
        };
        let header_bytes = unsafe {
            std::slice::from_raw_parts(
                (&header as *const DropFiles).cast::<u8>(),
                std::mem::size_of::<DropFiles>(),
            )
        };
        let path_bytes = unsafe {
            std::slice::from_raw_parts(
                wide.as_ptr().cast::<u8>(),
                wide.len() * std::mem::size_of::<u16>(),
            )
        };
        let mut payload = Vec::with_capacity(header_bytes.len() + path_bytes.len());
        payload.extend_from_slice(header_bytes);
        payload.extend_from_slice(path_bytes);
        payload
    }

    unsafe fn set_data(payload: &[u8]) -> Result<(), String> {
        if EmptyClipboard() == 0 {
            return Err("Не удалось очистить буфер обмена".to_string());
        }
        let memory = GlobalAlloc(GMEM_MOVEABLE, payload.len());
        if memory.is_null() {
            return Err("Не удалось выделить память для буфера обмена".to_string());
        }
        let target = GlobalLock(memory).cast::<u8>();
        if target.is_null() {
            GlobalFree(memory);
            return Err("Не удалось записать файлы в буфер обмена".to_string());
        }
        std::ptr::copy_nonoverlapping(payload.as_ptr(), target, payload.len());
        GlobalUnlock(memory);
        if SetClipboardData(CF_HDROP, memory).is_null() {
            GlobalFree(memory);
            return Err("Не удалось положить файлы в буфер обмена".to_string());
        }
        Ok(())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn payload_has_dropfiles_header_and_wide_double_zero_paths() {
            let path = "D:/work/onto/file.txt";
            let payload = drop_list_payload(&[PathBuf::from(path)]);
            let wide_chars = path.encode_utf16().count() + 1 + 1;
            assert_eq!(payload.len(), std::mem::size_of::<DropFiles>() + wide_chars * 2);
            let header = u32::from_ne_bytes(payload[0..4].try_into().unwrap());
            assert_eq!(header, std::mem::size_of::<DropFiles>() as u32);
            let f_wide = i32::from_ne_bytes(payload[16..20].try_into().unwrap());
            assert_eq!(f_wide, 1);
            let wide_tail = &payload[std::mem::size_of::<DropFiles>()..];
            assert_eq!(wide_tail[wide_tail.len() - 4..], [0, 0, 0, 0]);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_empty_file_list() {
        assert!(copy_files_to_clipboard(Vec::new()).is_err());
        assert!(copy_files_to_clipboard(vec!["D:/onto-missing-file-xyz.txt".to_string()]).is_err());
    }

    #[test]
    fn missing_label_uses_short_names_and_caps_list() {
        assert_eq!(missing_label(&["D:/work/one.txt".to_string()]), "one.txt");
        let many: Vec<String> = ["a/one.txt", "b/two.txt", "c/three.txt", "d/four.txt"]
            .into_iter()
            .map(String::from)
            .collect();
        assert_eq!(missing_label(&many), "one.txt, two.txt, three.txt и еще 1");
    }
}
