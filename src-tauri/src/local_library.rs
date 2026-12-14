//! Local audio library scanner, metadata & cover extractor, and portable index storage.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use lofty::config::WriteOptions;
use lofty::file::{AudioFile, FileType, TaggedFileExt};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey, Tag};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::Manager;
use walkdir::WalkDir;

use crate::portable;

const AUDIO_EXTENSIONS: &[&str] = &["mp3", "flac", "wav", "ogg", "m4a", "aac", "opus"];

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLibraryConfig {
    #[serde(default)]
    pub folders: Vec<String>,
    #[serde(default)]
    pub initialized: bool,
    #[serde(default)]
    pub view_mode: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalTrack {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub genre: String,
    pub year: Option<u32>,
    pub track_number: Option<u32>,
    pub duration: u32,
    pub bitrate: Option<u32>,
    pub codec: String,
    pub cover_path: Option<String>,
    #[serde(default)]
    pub rating: u8,
    #[serde(default)]
    pub play_count: u32,
    #[serde(default)]
    pub added_at: u64,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn is_supported_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTENSIONS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn short_sha256(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut hex = String::with_capacity(16);
    for b in &digest[..8] {
        use std::fmt::Write;
        let _ = write!(hex, "{b:02x}");
    }
    hex
}

pub fn track_id_for_path(cleaned_path: &str) -> String {
    format!("local_{}", short_sha256(cleaned_path.to_lowercase().as_bytes()))
}

pub fn cover_hash_key(album_artist: &str, album: &str, image_bytes: &[u8]) -> String {
    if !album.trim().is_empty() {
        let key = format!("{}::{}", album_artist.trim().to_lowercase(), album.trim().to_lowercase());
        short_sha256(key.as_bytes())
    } else {
        short_sha256(image_bytes)
    }
}

fn codec_label(file_type: FileType, ext_fallback: &str) -> String {
    match file_type {
        FileType::Flac => "FLAC".into(),
        FileType::Mpeg => "MP3".into(),
        FileType::Wav => "WAV".into(),
        FileType::Vorbis => "OGG".into(),
        FileType::Opus => "OPUS".into(),
        FileType::Mp4 => "M4A".into(),
        FileType::Aac => "AAC".into(),
        _ => ext_fallback.to_ascii_uppercase(),
    }
}

fn cover_extension(mime: Option<&MimeType>) -> &'static str {
    match mime {
        Some(MimeType::Png) => "png",
        Some(MimeType::Gif) => "gif",
        Some(MimeType::Bmp) => "bmp",
        Some(MimeType::Unknown(m)) if m.eq_ignore_ascii_case("image/webp") => "webp",
        _ => "jpg",
    }
}

fn normalize_folders(folders: Vec<String>) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for raw in folders {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let key = if cfg!(windows) {
            trimmed.to_lowercase()
        } else {
            trimmed.to_string()
        };
        if seen.insert(key) {
            out.push(trimmed.to_string());
        }
    }
    out
}

fn non_empty(s: Option<std::borrow::Cow<'_, str>>) -> Option<String> {
    s.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn extract_track(file_path: &Path, cleaned_path: String, covers_dir: &Path) -> LocalTrack {
    let id = track_id_for_path(&cleaned_path);
    let ext = file_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_uppercase();
    let stem = file_path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Без названия".to_string());

    let mut title = stem;
    let mut artist = "Неизвестный исполнитель".to_string();
    let mut album = String::new();
    let mut album_artist = String::new();
    let mut genre = String::new();
    let mut year = None;
    let mut track_number = None;
    let mut duration = 0u32;
    let mut bitrate = None;
    let mut codec = ext.clone();
    let mut cover_path = None;

    let tagged = Probe::open(file_path)
        .ok()
        .and_then(|p| p.guess_file_type().ok())
        .and_then(|p| p.read().ok());

    if let Some(tf) = tagged {
        let props = tf.properties();
        duration = props.duration().as_secs_f64().round() as u32;
        bitrate = props.audio_bitrate().or_else(|| props.overall_bitrate());
        codec = codec_label(tf.file_type(), &ext);

        if let Some(tag) = tf.primary_tag().or_else(|| tf.first_tag()) {
            if let Some(t) = non_empty(tag.title()) {
                title = t;
            }
            if let Some(a) = non_empty(tag.artist()) {
                artist = a;
            }
            if let Some(al) = non_empty(tag.album()) {
                album = al;
            }
            if let Some(aa) = tag
                .get_string(&ItemKey::AlbumArtist)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
            {
                album_artist = aa;
            }
            if let Some(g) = non_empty(tag.genre()) {
                genre = g;
            }
            year = tag.year();
            track_number = tag.track();

            let eff_album_artist = if album_artist.is_empty() {
                artist.as_str()
            } else {
                album_artist.as_str()
            };

            let pics = tag.pictures();
            let chosen = pics
                .iter()
                .find(|p| p.pic_type() == PictureType::CoverFront && !p.data().is_empty())
                .or_else(|| pics.iter().find(|p| !p.data().is_empty()));

            if let Some(pic) = chosen {
                let hash = cover_hash_key(eff_album_artist, &album, pic.data());
                let ext = cover_extension(pic.mime_type());
                let dest = covers_dir.join(format!("{hash}.{ext}"));
                if dest.is_file() || portable::write_atomic(&dest, pic.data()).is_ok() {
                    cover_path = Some(portable::clean_path(&dest));
                }
            }
        }
    }

    if album_artist.is_empty() {
        album_artist = artist.clone();
    }

    LocalTrack {
        id,
        path: cleaned_path,
        title,
        artist,
        album,
        album_artist,
        genre,
        year,
        track_number,
        duration,
        bitrate,
        codec,
        cover_path,
        rating: 0,
        play_count: 0,
        added_at: 0,
    }
}

#[tauri::command]
pub fn local_default_music_dir(app: tauri::AppHandle) -> Result<Option<String>, String> {
    match app.path().audio_dir() {
        Ok(dir) if dir.is_dir() => Ok(Some(portable::clean_path(&dir))),
        _ => Ok(None),
    }
}

#[tauri::command]
pub async fn local_get_config() -> Result<LocalLibraryConfig, String> {
    let path = portable::local_config_path()?;
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_file() {
            return Ok(LocalLibraryConfig::default());
        }
        let raw = std::fs::read_to_string(&path).map_err(|e| format!("read local_config failed: {e}"))?;
        let mut cfg: LocalLibraryConfig =
            serde_json::from_str(&raw).map_err(|e| format!("parse local_config failed: {e}"))?;
        cfg.folders = normalize_folders(cfg.folders);
        Ok(cfg)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_save_config(mut config: LocalLibraryConfig) -> Result<LocalLibraryConfig, String> {
    config.folders = normalize_folders(config.folders);
    let path = portable::local_config_path()?;
    let saved = config.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = serde_json::to_vec_pretty(&config)
            .map_err(|e| format!("serialize local_config failed: {e}"))?;
        portable::write_atomic(&path, &bytes)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(saved)
}

#[tauri::command]
pub async fn local_load_library() -> Result<Vec<LocalTrack>, String> {
    let path = portable::local_library_path()?;
    tauri::async_runtime::spawn_blocking(move || {
        if !path.is_file() {
            return Ok(Vec::new());
        }
        let raw = std::fs::read_to_string(&path).map_err(|e| format!("read local_library failed: {e}"))?;
        let tracks: Vec<LocalTrack> =
            serde_json::from_str(&raw).map_err(|e| format!("parse local_library failed: {e}"))?;
        Ok(tracks)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn scan_local_folders(paths: Vec<String>) -> Result<Vec<LocalTrack>, String> {
    let folders = normalize_folders(paths);
    let covers_dir = portable::covers_dir()?;
    let library_path = portable::local_library_path()?;

    tauri::async_runtime::spawn_blocking(move || {
        let mut existing_meta: HashMap<String, (u8, u32, u64)> = HashMap::new();
        if library_path.is_file() {
            if let Ok(raw) = std::fs::read_to_string(&library_path) {
                if let Ok(prev) = serde_json::from_str::<Vec<LocalTrack>>(&raw) {
                    for t in prev {
                        existing_meta.insert(t.id, (t.rating.min(5), t.play_count, t.added_at));
                    }
                }
            }
        }
        let scan_ts = now_ms();
        let mut seen = HashSet::new();
        let mut tracks = Vec::new();

        for root in folders {
            let root_path = PathBuf::from(&root);
            if !root_path.is_dir() {
                continue;
            }
            for entry in WalkDir::new(&root_path).follow_links(false).into_iter().flatten() {
                if !entry.file_type().is_file() {
                    continue;
                }
                let p = entry.path();
                if !is_supported_audio(p) {
                    continue;
                }
                let canon = std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf());
                let cleaned = portable::clean_path(&canon);
                let dedupe_key = if cfg!(windows) {
                    cleaned.to_lowercase()
                } else {
                    cleaned.clone()
                };
                if !seen.insert(dedupe_key) {
                    continue;
                }
                let mut track = extract_track(&canon, cleaned, &covers_dir);
                if let Some(&(rating, play_count, added_at)) = existing_meta.get(&track.id) {
                    track.rating = rating;
                    track.play_count = play_count;
                    track.added_at = if added_at > 0 { added_at } else { scan_ts };
                } else {
                    track.added_at = scan_ts;
                }
                tracks.push(track);
            }
        }

        tracks.sort_by(|a, b| {
            a.album_artist
                .to_lowercase()
                .cmp(&b.album_artist.to_lowercase())
                .then_with(|| a.album.to_lowercase().cmp(&b.album.to_lowercase()))
                .then_with(|| a.track_number.unwrap_or(u32::MAX).cmp(&b.track_number.unwrap_or(u32::MAX)))
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });

        let bytes = serde_json::to_vec_pretty(&tracks)
            .map_err(|e| format!("serialize local_library failed: {e}"))?;
        portable::write_atomic(&library_path, &bytes)?;
        Ok(tracks)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalLyricsResult {
    pub synced_lyrics: Option<String>,
    pub plain_lyrics: Option<String>,
    pub source: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LrclibGetResponse {
    synced_lyrics: Option<String>,
    plain_lyrics: Option<String>,
}

pub fn has_lrc_timestamps(text: &str) -> bool {
    let bytes = text.as_bytes();
    let mut i = 0;
    while i + 5 < bytes.len() {
        if bytes[i] == b'[' {
            let mut j = i + 1;
            let mut digits = 0;
            while j < bytes.len() && bytes[j].is_ascii_digit() && digits < 3 {
                digits += 1;
                j += 1;
            }
            if (1..=2).contains(&digits)
                && j + 2 < bytes.len()
                && bytes[j] == b':'
                && bytes[j + 1].is_ascii_digit()
                && bytes[j + 2].is_ascii_digit()
            {
                return true;
            }
        }
        i += 1;
    }
    false
}

struct LocalLyricsProbe {
    tag_lyrics: Option<String>,
    lrc_text: Option<String>,
    artist: String,
    title: String,
    album: String,
    duration: u32,
}

fn probe_local_lyrics_sync(path: &Path) -> LocalLyricsProbe {
    let mut tag_lyrics: Option<String> = None;
    let mut artist = String::new();
    let mut title = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let mut album = String::new();
    let mut duration = 0u32;

    if let Some(tf) = Probe::open(path)
        .ok()
        .and_then(|p| p.guess_file_type().ok())
        .and_then(|p| p.read().ok())
    {
        duration = tf.properties().duration().as_secs_f64().round() as u32;
        if let Some(tag) = tf.primary_tag().or_else(|| tf.first_tag()) {
            if let Some(t) = non_empty(tag.title()) {
                title = t;
            }
            if let Some(a) = non_empty(tag.artist()) {
                artist = a;
            }
            if let Some(al) = non_empty(tag.album()) {
                album = al;
            }
            if let Some(lyr) = tag
                .get_string(&ItemKey::Lyrics)
                .map(|v| v.trim().to_string())
                .filter(|v| !v.is_empty())
            {
                tag_lyrics = Some(lyr);
            }
        }
        if tag_lyrics.is_none() {
            for tag in tf.tags() {
                if let Some(lyr) = tag
                    .get_string(&ItemKey::Lyrics)
                    .map(|v| v.trim().to_string())
                    .filter(|v| !v.is_empty())
                {
                    tag_lyrics = Some(lyr);
                    break;
                }
            }
        }
    }

    let lrc_path = path.with_extension("lrc");
    let lrc_text = if lrc_path.is_file() {
        std::fs::read(&lrc_path).ok().and_then(|bytes| {
            let s = String::from_utf8_lossy(&bytes);
            let trimmed = s.trim_start_matches('\u{feff}').trim().to_string();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed)
            }
        })
    } else {
        None
    };

    LocalLyricsProbe {
        tag_lyrics,
        lrc_text,
        artist,
        title,
        album,
        duration,
    }
}

#[tauri::command]
pub async fn get_local_track_lyrics(
    http: tauri::State<'_, crate::http::Http>,
    local_path: String,
) -> Result<Option<LocalLyricsResult>, String> {
    let path = PathBuf::from(&local_path);
    if !path.is_file() {
        return Ok(None);
    }

    let probed = tauri::async_runtime::spawn_blocking(move || probe_local_lyrics_sync(&path))
        .await
        .map_err(|e| e.to_string())?;

    if let Some(ref tag) = probed.tag_lyrics {
        if has_lrc_timestamps(tag) {
            return Ok(Some(LocalLyricsResult {
                synced_lyrics: Some(tag.clone()),
                plain_lyrics: None,
                source: "tag".into(),
            }));
        }
    }
    if let Some(ref lrc) = probed.lrc_text {
        if has_lrc_timestamps(lrc) {
            return Ok(Some(LocalLyricsResult {
                synced_lyrics: Some(lrc.clone()),
                plain_lyrics: None,
                source: "lrc".into(),
            }));
        }
    }
    if let Some(tag) = probed.tag_lyrics {
        return Ok(Some(LocalLyricsResult {
            synced_lyrics: None,
            plain_lyrics: Some(tag),
            source: "tag".into(),
        }));
    }
    if let Some(lrc) = probed.lrc_text {
        return Ok(Some(LocalLyricsResult {
            synced_lyrics: None,
            plain_lyrics: Some(lrc),
            source: "lrc".into(),
        }));
    }

    if probed.artist.is_empty()
        || probed.title.is_empty()
        || probed.artist == "Неизвестный исполнитель"
    {
        return Ok(None);
    }

    let mut url = url::Url::parse("https://lrclib.net/api/get").map_err(|e| e.to_string())?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("artist_name", &probed.artist);
        q.append_pair("track_name", &probed.title);
        if !probed.album.is_empty() {
            q.append_pair("album_name", &probed.album);
        }
        if probed.duration > 0 {
            q.append_pair("duration", &probed.duration.to_string());
        }
    }

    let resp = http
        .client
        .get(url)
        .timeout(std::time::Duration::from_secs(10))
        .header(
            reqwest::header::USER_AGENT,
            concat!("SheltBee/", env!("CARGO_PKG_VERSION"), " (lyrics)"),
        )
        .header(reqwest::header::ACCEPT, "application/json")
        .send()
        .await;

    let Ok(resp) = resp else {
        return Ok(None);
    };
    if !resp.status().is_success() {
        return Ok(None);
    }

    let Ok(data) = resp.json::<LrclibGetResponse>().await else {
        return Ok(None);
    };
    let synced = data
        .synced_lyrics
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let plain = data
        .plain_lyrics
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if synced.is_none() && plain.is_none() {
        return Ok(None);
    }

    Ok(Some(LocalLyricsResult {
        synced_lyrics: synced,
        plain_lyrics: plain,
        source: "lrclib".into(),
    }))
}

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TagUpdates {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    #[serde(default)]
    pub clear_year: bool,
    pub track_number: Option<u32>,
    #[serde(default)]
    pub clear_track_number: bool,
    pub lyrics: Option<String>,
    pub cover_image_path: Option<String>,
    #[serde(default)]
    pub remove_cover: bool,
}

fn detect_image_mime(path: &Path, bytes: &[u8]) -> MimeType {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return MimeType::Png;
    }
    if bytes.starts_with(b"GIF8") {
        return MimeType::Gif;
    }
    if bytes.starts_with(b"BM") {
        return MimeType::Bmp;
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return MimeType::Unknown("image/webp".to_string());
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => MimeType::Png,
        Some("gif") => MimeType::Gif,
        Some("bmp") => MimeType::Bmp,
        Some("webp") => MimeType::Unknown("image/webp".to_string()),
        _ => MimeType::Jpeg,
    }
}

fn load_library_sync(library_path: &Path) -> Result<Vec<LocalTrack>, String> {
    if !library_path.is_file() {
        return Ok(Vec::new());
    }
    let raw = std::fs::read_to_string(library_path)
        .map_err(|e| format!("read local_library failed: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("parse local_library failed: {e}"))
}

fn save_library_sync(library_path: &Path, tracks: &mut [LocalTrack]) -> Result<(), String> {
    tracks.sort_by(|a, b| {
        a.album_artist
            .to_lowercase()
            .cmp(&b.album_artist.to_lowercase())
            .then_with(|| a.album.to_lowercase().cmp(&b.album.to_lowercase()))
            .then_with(|| a.track_number.unwrap_or(u32::MAX).cmp(&b.track_number.unwrap_or(u32::MAX)))
            .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
    });
    let bytes = serde_json::to_vec_pretty(tracks)
        .map_err(|e| format!("serialize local_library failed: {e}"))?;
    portable::write_atomic(library_path, &bytes)
}

#[tauri::command]
pub async fn local_read_embedded_lyrics(local_path: String) -> Result<Option<String>, String> {
    let path = PathBuf::from(&local_path);
    if !path.is_file() {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || {
        let probed = probe_local_lyrics_sync(&path);
        Ok(probed.tag_lyrics)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn update_local_track_tags(
    local_paths: Vec<String>,
    updates: TagUpdates,
) -> Result<Vec<LocalTrack>, String> {
    if local_paths.is_empty() {
        return Err("Не выбраны файлы для редактирования тегов.".into());
    }
    let covers_dir = portable::covers_dir()?;
    let library_path = portable::local_library_path()?;

    tauri::async_runtime::spawn_blocking(move || {
        let new_cover = if let Some(ref img_path_str) = updates.cover_image_path {
            let img_path = PathBuf::from(img_path_str);
            let bytes = std::fs::read(&img_path)
                .map_err(|e| format!("Не удалось прочитать файл обложки: {e}"))?;
            if bytes.is_empty() {
                return Err("Файл обложки пуст.".into());
            }
            let mime = detect_image_mime(&img_path, &bytes);
            let img_hash = short_sha256(&bytes);
            let ext = cover_extension(Some(&mime));
            Some((bytes, mime, img_hash, ext))
        } else {
            None
        };

        let mut library = load_library_sync(&library_path)?;

        for raw_path in &local_paths {
            let p = PathBuf::from(raw_path);
            if !p.is_file() {
                return Err(format!("Файл не найден: {raw_path}"));
            }
            let canon = std::fs::canonicalize(&p).unwrap_or_else(|_| p.clone());
            let cleaned = portable::clean_path(&canon);
            let id = track_id_for_path(&cleaned);

            let mut tagged = Probe::open(&canon)
                .map_err(|e| format!("Не удалось открыть аудиофайл: {e}"))?
                .guess_file_type()
                .map_err(|e| format!("Не удалось определить формат файла: {e}"))?
                .read()
                .map_err(|e| format!("Не удалось прочитать теги файла: {e}"))?;

            let tag_type = tagged
                .primary_tag()
                .or_else(|| tagged.first_tag())
                .map(|t| t.tag_type())
                .unwrap_or_else(|| tagged.primary_tag_type());

            if tagged.tag(tag_type).is_none() {
                tagged.insert_tag(Tag::new(tag_type));
            }

            {
                let tag = tagged
                    .tag_mut(tag_type)
                    .ok_or_else(|| "Не удалось инициализировать тег файла.".to_string())?;

                if let Some(ref v) = updates.title {
                    let t = v.trim();
                    if t.is_empty() {
                        tag.remove_title();
                    } else {
                        tag.set_title(t.to_string());
                    }
                }
                if let Some(ref v) = updates.artist {
                    let a = v.trim();
                    if a.is_empty() {
                        tag.remove_artist();
                    } else {
                        tag.set_artist(a.to_string());
                    }
                }
                if let Some(ref v) = updates.album {
                    let al = v.trim();
                    if al.is_empty() {
                        tag.remove_album();
                    } else {
                        tag.set_album(al.to_string());
                    }
                }
                if let Some(ref v) = updates.album_artist {
                    let aa = v.trim();
                    if aa.is_empty() {
                        tag.remove_key(&ItemKey::AlbumArtist);
                    } else {
                        tag.insert_text(ItemKey::AlbumArtist, aa.to_string());
                    }
                }
                if let Some(ref v) = updates.genre {
                    let g = v.trim();
                    if g.is_empty() {
                        tag.remove_genre();
                    } else {
                        tag.set_genre(g.to_string());
                    }
                }
                if updates.clear_year {
                    tag.remove_year();
                } else if let Some(y) = updates.year {
                    tag.set_year(y);
                }
                if updates.clear_track_number {
                    tag.remove_track();
                } else if let Some(tn) = updates.track_number {
                    tag.set_track(tn);
                }
                if let Some(ref v) = updates.lyrics {
                    let lyr = v.trim();
                    if lyr.is_empty() {
                        tag.remove_key(&ItemKey::Lyrics);
                    } else {
                        tag.insert_text(ItemKey::Lyrics, lyr.to_string());
                    }
                }

                if updates.remove_cover {
                    tag.remove_picture_type(PictureType::CoverFront);
                    let count = tag.picture_count();
                    for idx in (0..count).rev() {
                        let _ = tag.remove_picture(idx as usize);
                    }
                } else if let Some((ref bytes, ref mime, _, _)) = new_cover {
                    let count = tag.picture_count();
                    for idx in (0..count).rev() {
                        let _ = tag.remove_picture(idx as usize);
                    }
                    tag.push_picture(Picture::new_unchecked(
                        PictureType::CoverFront,
                        Some(mime.clone()),
                        None,
                        bytes.clone(),
                    ));
                }
            }

            tagged
                .save_to_path(&canon, WriteOptions::default())
                .map_err(|e| format!("Не удалось сохранить теги в файл: {e}"))?;

            let mut refreshed = extract_track(&canon, cleaned, &covers_dir);
            if updates.remove_cover {
                refreshed.cover_path = None;
            } else if let Some((ref bytes, _, ref img_hash, ext)) = new_cover {
                let alb_key = cover_hash_key(&refreshed.album_artist, &refreshed.album, bytes);
                let dest = covers_dir.join(format!("{alb_key}_{img_hash}.{ext}"));
                if !dest.is_file() {
                    portable::write_atomic(&dest, bytes)?;
                }
                refreshed.cover_path = Some(portable::clean_path(&dest));
            }

            if let Some(existing) = library.iter_mut().find(|t| t.id == id || t.path.eq_ignore_ascii_case(&refreshed.path)) {
                refreshed.rating = existing.rating.min(5);
                refreshed.play_count = existing.play_count;
                refreshed.added_at = if existing.added_at > 0 { existing.added_at } else { now_ms() };
                *existing = refreshed;
            } else {
                refreshed.added_at = now_ms();
                library.push(refreshed);
            }
        }

        save_library_sync(&library_path, &mut library)?;
        Ok(library)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_set_track_rating(track_id: String, rating: u8) -> Result<LocalTrack, String> {
    let library_path = portable::local_library_path()?;
    let clamped = rating.min(5);
    tauri::async_runtime::spawn_blocking(move || {
        let mut library = load_library_sync(&library_path)?;
        let Some(pos) = library.iter().position(|t| t.id == track_id) else {
            return Err("Трек не найден в локальной библиотеке.".into());
        };
        library[pos].rating = clamped;
        let updated = library[pos].clone();
        let bytes = serde_json::to_vec_pretty(&library)
            .map_err(|e| format!("serialize local_library failed: {e}"))?;
        portable::write_atomic(&library_path, &bytes)?;
        Ok(updated)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_increment_play_count(track_id: String) -> Result<Option<LocalTrack>, String> {
    let library_path = portable::local_library_path()?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut library = load_library_sync(&library_path)?;
        let Some(pos) = library.iter().position(|t| t.id == track_id) else {
            return Ok(None);
        };
        library[pos].play_count = library[pos].play_count.saturating_add(1);
        let updated = library[pos].clone();
        let bytes = serde_json::to_vec_pretty(&library)
            .map_err(|e| format!("serialize local_library failed: {e}"))?;
        portable::write_atomic(&library_path, &bytes)?;
        Ok(Some(updated))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn supports_expected_audio_extensions_case_insensitively() {
        for ext in ["mp3", "FLAC", "wav", "Ogg", "m4a", "AAC", "opus"] {
            assert!(is_supported_audio(Path::new(&format!("C:/Music/track.{ext}"))));
        }
        assert!(!is_supported_audio(Path::new("C:/Music/cover.jpg")));
        assert!(!is_supported_audio(Path::new("C:/Music/notes.txt")));
    }

    #[test]
    fn cover_hash_key_is_deterministic_per_album() {
        let a = cover_hash_key("Artist", "Album", b"img1");
        let b = cover_hash_key("artist", "album", b"img2");
        assert_eq!(a, b);
        assert_eq!(a.len(), 16);

        let s1 = cover_hash_key("Artist", "", b"img1");
        let s2 = cover_hash_key("Artist", "", b"img2");
        assert_ne!(s1, s2);
    }

    #[test]
    fn detects_lrc_timestamps_correctly() {
        assert!(has_lrc_timestamps("[00:12.34]Hello world"));
        assert!(has_lrc_timestamps("[1:05]Line"));
        assert!(!has_lrc_timestamps("Just plain lyrics without timestamps"));
        assert!(!has_lrc_timestamps("[Verse 1]"));
    }

    #[test]
    fn deserializes_legacy_local_track_with_default_rating_and_play_count() {
        let raw = r#"{
            "id": "local_1234",
            "path": "C:/Music/test.flac",
            "title": "Test",
            "artist": "Artist",
            "album": "Album",
            "albumArtist": "Artist",
            "genre": "Electronic",
            "year": 2025,
            "trackNumber": 1,
            "duration": 180,
            "bitrate": 900,
            "codec": "FLAC",
            "coverPath": null
        }"#;
        let t: LocalTrack = serde_json::from_str(raw).expect("parse legacy LocalTrack");
        assert_eq!(t.rating, 0);
        assert_eq!(t.play_count, 0);
        assert_eq!(t.added_at, 0);
    }
}
