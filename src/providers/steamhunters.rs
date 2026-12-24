//! Achievement pictures from Steam Hunters, for when Steam does not answer.

use std::time::Duration;

use serde_json::Value;

use super::{
    gate::{Lane, Limits},
    transport::{ProviderError, Transport},
};
use crate::activity::upload::{identifier_in, is_identifier};

pub struct SteamHunters {
    transport: Transport,
    base: String,
}

impl SteamHunters {
    pub fn new(http: reqwest::Client, base: String) -> Self {
        let limits = Limits { spacing: Duration::from_millis(500), per_minute: Some(40), open: 1 };
        Self { transport: Transport::new("Steam Hunters", http, limits, Duration::from_secs(6)), base }
    }

    /// Achievement keys with the file names of their pictures.
    pub async fn achievement_icons(
        &self,
        lane: Lane,
        app_id: &str,
    ) -> Result<Vec<(String, String)>, ProviderError> {
        // The address has changed over time, and so has the form.
        for path in [
            format!("/api/apps/{app_id}/achievements"),
            format!("/api/steam-games/{app_id}/achievements"),
            format!("/apps/{app_id}/achievements.json"),
        ] {
            let url = format!("{}{path}", self.base);
            match self.transport.json::<Value>(lane, || self.transport.http.get(&url)).await {
                Ok(answer) => {
                    let icons = icons_in(&answer);
                    if !icons.is_empty() {
                        return Ok(icons);
                    }
                }
                Err(
                    ProviderError::NotFound(_)
                    | ProviderError::Unreadable(_)
                    | ProviderError::Refused { .. },
                ) => {}
                Err(error) => return Err(error),
            }
        }
        Err(ProviderError::NotFound("Steam Hunters"))
    }
}

/// A picture's file name, from an address, a file name or a bare hash.
pub(super) fn file_name(icon: &str) -> Option<String> {
    let icon = icon.trim();
    identifier_in(icon).or_else(|| {
        let name = if icon.contains('.') { icon.to_owned() } else { format!("{icon}.jpg") };
        is_identifier(&name).then_some(name)
    })
}

fn icons_in(answer: &Value) -> Vec<(String, String)> {
    const KEYS: [&str; 8] = [
        "internal_name",
        "apiname",
        "api_name",
        "apiName",
        "achievement_key",
        "achievementKey",
        "key",
        "achievement_name",
    ];
    const ICONS: [&str; 5] = ["icon", "icon_url", "iconUnlocked", "icon_unlocked", "unlocked_icon"];
    let list = ["/achievements", "/data/achievements", "/results"]
        .iter()
        .find_map(|path| answer.pointer(path).filter(|value| value.is_array() || value.is_object()))
        .unwrap_or(answer);
    let entries: Vec<(Option<&str>, &Value)> = match list {
        Value::Array(items) => items.iter().map(|item| (None, item)).collect(),
        Value::Object(items) => items.iter().map(|(key, item)| (Some(key.as_str()), item)).collect(),
        _ => Vec::new(),
    };
    let text = |item: &Value, names: &[&str]| {
        names.iter().find_map(|name| item.get(name).and_then(Value::as_str)).map(str::to_owned)
    };
    entries
        .into_iter()
        .filter_map(|(key, item)| {
            let name = text(item, &KEYS).or_else(|| key.map(str::to_owned))?;
            Some((name, file_name(&text(item, &ICONS)?)?))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn every_known_form_is_read() {
        let expected = [("WIN".to_owned(), "winner.jpg".to_owned())];
        let url =
            "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/480/winner.jpg";
        for answer in [
            json!({ "achievements": [{ "apiName": "WIN", "iconUnlocked": url }] }),
            json!({ "data": { "achievements": { "WIN": { "icon": "winner" } } } }),
            json!([{ "key": "WIN", "icon": "winner.jpg" }, { "key": "NO_ICON" }]),
        ] {
            assert_eq!(icons_in(&answer), expected, "{answer}");
        }
        assert!(icons_in(&json!("nothing")).is_empty());
        assert_eq!(file_name("../winner"), None);
    }
}
