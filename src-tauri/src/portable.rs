//! Portable data storage under `<exe_dir>/data/` (or `<project_root>/data/` in dev mode).

use std::path::{Path, PathBuf};

use serde_json::Value;

/// Returns the portable `data/` root directory, creating it if needed.
pub fn data_dir() -> Result<PathBuf, String> {
    let base = if cfg!(debug_assertions) {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .ok_or_else(|| "cannot resolve project root".to_string())?
            .to_path_buf()
    } else {
        std::env::current_exe()
            .map_err(|e| format!("cannot resolve current exe: {e}"))?
            .parent()
            .ok_or_else(|| "cannot resolve exe directory".to_string())?
            .to_path_buf()
    };
    let dir = base.join("data");
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create data dir: {e}"))?;
    Ok(dir)
}

/// Returns `data/covers/`, creating it if needed.
pub fn covers_dir() -> Result<PathBuf, String> {
    let dir = data_dir()?.join("covers");
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create covers dir: {e}"))?;
    Ok(dir)
}

/// Returns `data/config/`, creating it if needed.
pub fn config_dir() -> Result<PathBuf, String> {
    let dir = data_dir()?.join("config");
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create config dir: {e}"))?;
    Ok(dir)
}

pub fn local_config_path() -> Result<PathBuf, String> {
    Ok(data_dir()?.join("local_config.json"))
}

pub fn local_library_path() -> Result<PathBuf, String> {
    Ok(data_dir()?.join("local_library.json"))
}

pub fn youtube_cookies_path() -> Result<PathBuf, String> {
    Ok(data_dir()?.join("youtube_cookies.json"))
}

pub fn youtube_profile_path() -> Result<PathBuf, String> {
    Ok(data_dir()?.join("youtube_profile.json"))
}

pub fn youtube_webview_dir() -> Result<PathBuf, String> {
    let dir = data_dir()?.join("yt-webview");
    std::fs::create_dir_all(&dir).map_err(|e| format!("cannot create yt-webview dir: {e}"))?;
    Ok(dir)
}

/// Strips Windows `\\?\` and `\\?\UNC\` verbatim prefixes so `convertFileSrc` / WebView2 load cleanly.
pub fn clean_path(path: &Path) -> String {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s.into_owned()
    }
}

/// Writes `bytes` atomically via a sibling `.tmp` file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("cannot create parent dir: {e}"))?;
    }
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data");
    let tmp = path.with_file_name(format!(".{file_name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    std::fs::write(&tmp, bytes).map_err(|e| format!("write failed: {e}"))?;
    if let Err(err) = std::fs::rename(&tmp, path) {
        if path.exists() {
            let _ = std::fs::remove_file(path);
            if let Err(err2) = std::fs::rename(&tmp, path) {
                let _ = std::fs::remove_file(&tmp);
                return Err(format!("rename failed: {err2}"));
            }
        } else {
            let _ = std::fs::remove_file(&tmp);
            return Err(format!("rename failed: {err}"));
        }
    }
    Ok(())
}

fn validate_config_name(name: &str) -> Result<(), String> {
    if name.is_empty() || name.len() > 64 {
        return Err("invalid config name length".into());
    }
    if !name
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err("invalid characters in config name".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn portable_read_json(name: String) -> Result<Option<Value>, String> {
    validate_config_name(&name)?;
    let path = config_dir()?.join(format!("{name}.json"));
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_file() {
            return Ok(None);
        }
        let raw = std::fs::read_to_string(&path).map_err(|e| format!("read config failed: {e}"))?;
        let val: Value = serde_json::from_str(&raw).map_err(|e| format!("parse config failed: {e}"))?;
        Ok(Some(val))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn portable_write_json(name: String, data: Value) -> Result<(), String> {
    validate_config_name(&name)?;
    let path = config_dir()?.join(format!("{name}.json"));
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = serde_json::to_vec_pretty(&data).map_err(|e| format!("serialize config failed: {e}"))?;
        write_atomic(&path, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clean_path_strips_verbatim_prefixes() {
        assert_eq!(clean_path(Path::new(r"\\?\C:\Users\Test\Music\a.mp3")), r"C:\Users\Test\Music\a.mp3");
        assert_eq!(clean_path(Path::new(r"\\?\UNC\server\share\a.flac")), r"\\server\share\a.flac");
        assert_eq!(clean_path(Path::new(r"D:\Music\song.opus")), r"D:\Music\song.opus");
    }

    #[test]
    fn validate_config_name_accepts_safe_names_only() {
        assert!(validate_config_name("eq-settings-v1").is_ok());
        assert!(validate_config_name("session_1").is_ok());
        assert!(validate_config_name("").is_err());
        assert!(validate_config_name("../escape").is_err());
        assert!(validate_config_name("a/b").is_err());
    }
}
