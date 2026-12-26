//! Serves the built web app from inside the binary.

use std::borrow::Cow;

use axum::{
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode, Uri, header},
    response::{IntoResponse, Response},
};
use bytes::Bytes;
use rust_embed::{EmbeddedFile, RustEmbed};

use crate::{
    api::account::{AccountState, bootstrap},
    domain::settings::Theme,
    error::Result,
    state::AppState,
};

#[derive(RustEmbed)]
#[folder = "web/dist"]
#[allow_missing = true]
struct Assets;

const MISSING: &str = "The web app is not built. Run `bun run build` in web/, or use its dev server.";

/// The compressed copies the web build makes, smallest first.
const COPIES: [(&str, &str); 2] = [("br", ".br"), ("gzip", ".gz")];

/// Whether a browser takes an encoding. It can also refuse one, with `q=0`.
fn accepts(headers: &HeaderMap, encoding: &str) -> bool {
    headers
        .get_all(header::ACCEPT_ENCODING)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .any(|offer| {
            let (name, weight) = offer.split_once(';').unwrap_or((offer, ""));
            let weight = weight.trim().strip_prefix("q=").unwrap_or("1");
            name.trim().eq_ignore_ascii_case(encoding)
                && weight.parse::<f32>().is_ok_and(|weight| weight > 0.0)
        })
}

/// The smallest copy of a file the browser takes. A development build has none.
fn copy_of(path: &str, headers: &HeaderMap) -> Option<(&'static str, EmbeddedFile)> {
    COPIES
        .iter()
        .filter(|(encoding, _)| accepts(headers, encoding))
        .find_map(|(encoding, ending)| Some((*encoding, Assets::get(&format!("{path}{ending}"))?)))
}

/// Files by path; every other path is a page of the app.
pub async fn serve(State(app): State<AppState>, headers: HeaderMap, uri: Uri) -> Result<Response> {
    let path = uri.path().trim_start_matches('/');
    if path != "index.html"
        && let Some(file) = Assets::get(path)
    {
        let content_type = file.metadata.mimetype().to_owned();
        let (encoding, file) = match copy_of(path, &headers) {
            Some((encoding, copy)) => (Some(encoding), copy),
            None => (None, file),
        };
        let etag = format!("\"{}\"", hex::encode(&file.metadata.sha256_hash()[..16]));
        // Vite puts a content hash in these names, so they never change.
        let cache =
            if path.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
        if headers.get(header::IF_NONE_MATCH).is_some_and(|value| value.as_bytes() == etag.as_bytes()) {
            return Ok((StatusCode::NOT_MODIFIED, [(header::ETAG, etag)]).into_response());
        }
        let content = match file.data {
            Cow::Borrowed(content) => Bytes::from_static(content),
            Cow::Owned(content) => content.into(),
        };
        let headers = [
            (header::CONTENT_TYPE, content_type),
            (header::CACHE_CONTROL, cache.to_owned()),
            (header::ETAG, etag),
            (header::VARY, "accept-encoding".to_owned()),
        ];
        let encoding = encoding.map(|encoding| [(header::CONTENT_ENCODING, encoding)]);
        return Ok((headers, encoding, content).into_response());
    }
    if path.starts_with("assets/") {
        return Ok(StatusCode::NOT_FOUND.into_response());
    }
    let Some(page) = Assets::get("index.html") else {
        return Ok((StatusCode::NOT_FOUND, MISSING).into_response());
    };
    let page = String::from_utf8_lossy(&page.data);
    page_with_bootstrap(&app, &headers, &page).await
}

/// Puts the session and settings into the page, so the first paint already has
/// the right theme and no extra request is needed.
async fn page_with_bootstrap(app: &AppState, headers: &HeaderMap, page: &str) -> Result<Response> {
    let owner = app.sessions.authenticate(headers).await?;
    let bootstrap = bootstrap(app, owner.as_ref()).await?;
    let theme = match &bootstrap.settings {
        Some(settings) if matches!(bootstrap.account, AccountState::SignedIn { .. }) => settings.theme,
        _ => Theme::System,
    };
    // `<` could end the script element early.
    let data = serde_json::to_string(&bootstrap)?.replace('<', "\\u003c");
    let page = page.replacen("data-theme=\"system\"", &format!("data-theme=\"{theme}\""), 1).replacen(
        "</head>",
        &format!("<script id=\"bootstrap\" type=\"application/json\">{data}</script></head>"),
        1,
    );
    let mut response = page.into_response();
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodings_are_taken_as_offered() {
        let offered = |value: &str| {
            let headers =
                HeaderMap::from_iter([(header::ACCEPT_ENCODING, HeaderValue::from_str(value).unwrap())]);
            ["br", "gzip"].map(|encoding| accepts(&headers, encoding))
        };
        assert_eq!(offered("gzip, deflate, br, zstd"), [true, true]);
        // What browsers send without HTTPS.
        assert_eq!(offered("gzip, deflate"), [false, true]);
        assert_eq!(offered("br;q=0, GZIP;q=0.5"), [false, true]);
        assert_eq!(offered("identity"), [false, false]);
        assert!(!accepts(&HeaderMap::new(), "gzip"));
    }
}
