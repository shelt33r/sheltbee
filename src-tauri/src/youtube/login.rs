//! In-app WebView2 YouTube sign-in window with desktop Chrome User-Agent and stealth flags.
//! Captures YouTube session cookies directly from the embedded WebView2 cookie store and saves
//! them to portable `data/youtube_cookies.json`.

use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use url::Url;

use super::auth;

pub const YT_LOGIN_LABEL: &str = "yt-login";
pub const EV_LOGIN_STATE: &str = "youtube:login-state";

const CHROME_WIN_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";
const YT_LOGIN_URL: &str = "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fwww.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Ddesktop%26hl%3Dru%26next%3Dhttps%253A%252F%252Fwww.youtube.com%252F";
const STEALTH_INIT_JS: &str = "try { Object.defineProperty(navigator, 'webdriver', { get: () => undefined }); } catch {}";

fn emit_login_state(app: &AppHandle, open: bool) {
    let _ = app.emit_to("main", EV_LOGIN_STATE, json!({ "open": open }));
}

fn cookie_list_to_raw_values(cookies: Vec<cookie::Cookie<'static>>) -> Vec<Value> {
    cookies
        .into_iter()
        .map(|c| {
            let raw_dom = c.domain().unwrap_or(".youtube.com").trim();
            let domain = if raw_dom.is_empty() || raw_dom == "youtube.com" {
                ".youtube.com".to_owned()
            } else {
                raw_dom.to_owned()
            };
            let expires_opt = c.expires_datetime().map(|dt| dt.unix_timestamp() as f64);
            json!({
                "name": c.name(),
                "value": c.value(),
                "domain": domain,
                "path": c.path().unwrap_or("/"),
                "secure": c.secure().unwrap_or(false),
                "httpOnly": c.http_only().unwrap_or(false),
                "session": expires_opt.is_none(),
                "expires": expires_opt,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn yt_login(app: AppHandle) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(YT_LOGIN_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        emit_login_state(&app, true);
        return Ok(());
    }

    let url = Url::parse(YT_LOGIN_URL).map_err(|e| format!("bad YouTube login URL: {e}"))?;
    let profile_dir = crate::portable::youtube_webview_dir()?;

    WebviewWindowBuilder::new(&app, YT_LOGIN_LABEL, WebviewUrl::External(url))
        .title("Вход в YouTube — SheltBee")
        .inner_size(520.0, 740.0)
        .center()
        .user_agent(CHROME_WIN_UA)
        .additional_browser_args("--disable-blink-features=AutomationControlled")
        .data_directory(profile_dir)
        .initialization_script(STEALTH_INIT_JS)
        .build()
        .map_err(|e| format!("Не удалось открыть окно входа YouTube: {e}"))?;

    emit_login_state(&app, true);
    crate::journal::write("youtube", "opened in-app YouTube sign-in window");

    let app_bg = app.clone();
    tauri::async_runtime::spawn(async move {
        let yt_url: Url = "https://www.youtube.com/".parse().expect("valid youtube url");
        for _ in 0..1000 {
            tokio::time::sleep(Duration::from_millis(900)).await;
            let Some(win) = app_bg.get_webview_window(YT_LOGIN_LABEL) else {
                break;
            };
            let raw_cookies = win
                .cookies_for_url(yt_url.clone())
                .map(cookie_list_to_raw_values)
                .unwrap_or_default();
            if auth::validate_youtube_cookies(&raw_cookies, super::now_secs()).is_some() {
                match super::apply_inapp_cookies(&app_bg, &raw_cookies).await {
                    Ok(Some(_user)) => {
                        let _ = win.destroy();
                        crate::tray::show_main(&app_bg);
                        break;
                    }
                    Ok(None) => {}
                    Err(err) => {
                        crate::journal::write("youtube", &format!("in-app cookie apply error: {err}"));
                    }
                }
            }
        }
        emit_login_state(&app_bg, false);
    });

    Ok(())
}

#[tauri::command]
pub fn yt_login_cancel(app: AppHandle) {
    if let Some(win) = app.get_webview_window(YT_LOGIN_LABEL) {
        let _ = win.destroy();
    }
    emit_login_state(&app, false);
}
