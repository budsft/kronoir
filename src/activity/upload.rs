//! What Krotrek may send: its shape, its limits and its checks.

use std::collections::HashSet;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;

use crate::error::{Error, Result};

const MAX_ITEMS: usize = 100;
const MAX_DEFINITIONS: usize = 10_000;
pub const MAX_HASHES: usize = 10_000;
const MAX_LOOKUPS: usize = 100;
const MAX_KEY: usize = 256;
const MAX_TEXT: usize = 8 * 1024;

/// Unix milliseconds. Sent as a number or as RFC 3339 text.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Moment(pub i64);

impl<'de> Deserialize<'de> for Moment {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        use serde::de::Error;
        #[derive(Deserialize)]
        #[serde(untagged, expecting = "an RFC 3339 timestamp or a non-negative Unix timestamp")]
        enum Either {
            Number(i64),
            Text(String),
        }
        let millis = match Either::deserialize(deserializer)? {
            Either::Number(millis) => millis,
            Either::Text(text) => {
                // The parser also knows shorter forms than RFC 3339 allows.
                let has_seconds = text.as_bytes().get(16) == Some(&b':') && !text.starts_with(' ');
                let instant: Option<jiff::Timestamp> =
                    has_seconds.then(|| text.to_ascii_uppercase().parse().ok()).flatten();
                let nanos = instant
                    .ok_or_else(|| D::Error::custom("timestamp must be RFC 3339"))?
                    .as_nanosecond();
                i64::try_from(nanos.div_euclid(1_000_000))
                    .map_err(|_| D::Error::custom("timestamp is outside the supported range"))?
            }
        };
        if millis < 0 {
            return Err(D::Error::custom("timestamp must be non-negative"));
        }
        Ok(Self(millis))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameRef {
    pub source: String,
    pub source_game_id: String,
}

impl GameRef {
    pub fn new(source: String, source_game_id: String) -> Result<Self> {
        let game = Self { source, source_game_id };
        game.check()?;
        Ok(game)
    }

    pub fn steam(app_id: i64) -> Self {
        Self { source: "steam".into(), source_game_id: app_id.to_string() }
    }

    fn check(&self) -> Result<()> {
        if self.source != "steam" {
            return Err(Error::bad_request("invalid_source", "source must be steam"));
        }
        let id = self.source_game_id.as_bytes();
        if id.is_empty() || id.len() > 20 || id[0] == b'0' || !id.iter().all(u8::is_ascii_digit) {
            return Err(Error::bad_request(
                "invalid_source_game_id",
                "source_game_id must be a canonical positive decimal Steam AppID",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
pub struct ProgressUpload {
    #[serde(flatten)]
    pub game: GameRef,
    #[serde(default)]
    pub sessions: Vec<SessionUpload>,
    #[serde(default, alias = "unlocks")]
    pub achievements: Vec<UnlockUpload>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionUpload {
    pub session_id: Uuid,
    pub duration_seconds: i64,
    pub ended_at: Moment,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockUpload {
    pub achievement_key: String,
    /// Unknown when the game only says that it is unlocked.
    pub unlocked_at: Option<Moment>,
}

impl ProgressUpload {
    pub fn check(&self) -> Result<()> {
        self.game.check()?;
        if self.sessions.len() > MAX_ITEMS {
            return Err(Error::bad_request(
                "too_many_sessions",
                format!("at most {MAX_ITEMS} sessions may be sent"),
            ));
        }
        if self.achievements.len() > MAX_ITEMS {
            return Err(Error::bad_request(
                "too_many_achievements",
                format!("at most {MAX_ITEMS} achievements may be sent"),
            ));
        }
        if self.sessions.iter().any(|session| session.duration_seconds < 0) {
            return Err(Error::bad_request("invalid_duration", "duration_seconds must be non-negative"));
        }
        self.achievements.iter().try_for_each(|unlock| check_key(&unlock.achievement_key))
    }
}

/// `complete` replaces everything a provider said before; the others only add.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Completeness {
    Complete,
    Partial,
    Degraded,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogUpload {
    #[serde(alias = "provenance")]
    pub provider: String,
    pub fetched_at: Moment,
    pub completeness: Completeness,
    #[serde(alias = "definitions")]
    pub achievements: Vec<DefinitionUpload>,
    pub content_digest: Option<String>,
}

impl CatalogUpload {
    pub fn is_complete(&self) -> bool {
        self.completeness == Completeness::Complete
    }
}

#[derive(Debug, Deserialize)]
struct AssetUpload {
    sha256: String,
    mime_type: String,
    #[serde(rename = "sourceUrl")]
    source_url: Option<String>,
}

/// One achievement. Older clients nest the images; newer ones spell every
/// field out.
#[derive(Debug, Deserialize)]
pub struct DefinitionUpload {
    #[serde(alias = "apiName")]
    pub api_name: String,
    #[serde(alias = "displayName")]
    pub title: Option<String>,
    pub description: Option<String>,
    pub hidden: Option<bool>,
    #[serde(alias = "rarityPercent")]
    pub rarity: Option<f64>,
    #[serde(rename = "lockedAssetSha256", alias = "locked_asset_hash")]
    locked_hash: Option<String>,
    #[serde(rename = "lockedAssetMimeType", alias = "locked_asset_mime_type")]
    locked_mime: Option<String>,
    #[serde(rename = "lockedAssetSourceUrl", alias = "locked_asset_source_url")]
    locked_url: Option<String>,
    #[serde(rename = "unlockedAssetSha256", alias = "unlocked_asset_hash")]
    unlocked_hash: Option<String>,
    #[serde(rename = "unlockedAssetMimeType", alias = "unlocked_asset_mime_type")]
    unlocked_mime: Option<String>,
    #[serde(rename = "unlockedAssetSourceUrl", alias = "unlocked_asset_source_url")]
    unlocked_url: Option<String>,
    #[serde(rename = "unlockedAssetIdentifier", alias = "unlocked_asset_identifier")]
    unlocked_identifier: Option<String>,
    locked_asset: Option<AssetUpload>,
    unlocked_asset: Option<AssetUpload>,
}

/// Where the pictures of an achievement come from, in one form.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Pictures {
    pub locked_hash: Option<String>,
    pub locked_mime: Option<String>,
    pub locked_url: Option<String>,
    pub unlocked_hash: Option<String>,
    pub unlocked_mime: Option<String>,
    pub unlocked_url: Option<String>,
    pub unlocked_identifier: Option<String>,
}

impl DefinitionUpload {
    pub fn pictures(&self) -> Pictures {
        let (locked, unlocked) = (self.locked_asset.as_ref(), self.unlocked_asset.as_ref());
        let first =
            |nested: Option<&String>, flat: &Option<String>| nested.cloned().or_else(|| flat.clone());
        let unlocked_url =
            first(unlocked.and_then(|asset| asset.source_url.as_ref()), &self.unlocked_url);
        Pictures {
            locked_hash: first(locked.map(|asset| &asset.sha256), &self.locked_hash),
            locked_mime: first(locked.map(|asset| &asset.mime_type), &self.locked_mime),
            locked_url: first(locked.and_then(|asset| asset.source_url.as_ref()), &self.locked_url),
            unlocked_hash: first(unlocked.map(|asset| &asset.sha256), &self.unlocked_hash),
            unlocked_mime: first(unlocked.map(|asset| &asset.mime_type), &self.unlocked_mime),
            unlocked_identifier: self
                .unlocked_identifier
                .clone()
                .or_else(|| unlocked_url.as_deref().and_then(identifier_in)),
            unlocked_url,
        }
    }
}

impl CatalogUpload {
    pub fn check(&self, game: &GameRef, language: &str) -> Result<()> {
        check_language(language)?;
        if self.provider.is_empty() || self.provider.len() > 128 {
            return Err(Error::bad_request("invalid_provider", "provider is missing or too long"));
        }
        if self.achievements.len() > MAX_DEFINITIONS {
            return Err(Error::bad_request(
                "too_many_definitions",
                format!("at most {MAX_DEFINITIONS} definitions may be sent"),
            ));
        }
        let mut names = HashSet::new();
        for definition in &self.achievements {
            check_key(&definition.api_name)?;
            if !names.insert(&definition.api_name) {
                return Err(Error::bad_request(
                    "duplicate_definition",
                    "catalog contains duplicate achievement keys",
                ));
            }
            if [&definition.title, &definition.description]
                .into_iter()
                .flatten()
                .any(|text| text.len() > MAX_TEXT)
            {
                return Err(Error::bad_request("string_too_long", "catalog text is too long"));
            }
            if definition.rarity.is_some_and(|rarity| !(0.0..=100.0).contains(&rarity)) {
                return Err(Error::bad_request(
                    "invalid_rarity",
                    "rarity must be finite and between 0 and 100",
                ));
            }
            let pictures = definition.pictures();
            check_asset(&pictures.locked_hash, &pictures.locked_mime)?;
            check_asset(&pictures.unlocked_hash, &pictures.unlocked_mime)?;
            if [&pictures.locked_url, &pictures.unlocked_url]
                .into_iter()
                .flatten()
                .any(|url| !is_steam_image(url, &game.source_game_id))
            {
                return Err(Error::bad_request(
                    "invalid_asset_source_url",
                    "asset sourceUrl must be an approved HTTPS Steam achievement image URL",
                ));
            }
            if pictures
                .unlocked_identifier
                .as_deref()
                .is_some_and(|identifier| !is_identifier(identifier))
            {
                return Err(Error::bad_request(
                    "invalid_asset_identifier",
                    "unlockedAssetIdentifier is invalid",
                ));
            }
        }
        if let Some(claimed) = &self.content_digest {
            check_sha256(claimed)?;
            if *claimed != self.digest() {
                return Err(Error::bad_request(
                    "catalog_digest_mismatch",
                    "contentDigest does not match the normalized catalog",
                ));
            }
        }
        Ok(())
    }

    /// Identifies the content of a catalogue. Clients compute the same value,
    /// so its recipe must never change.
    pub fn digest(&self) -> String {
        let mut hash = Sha256::new();
        hash.update(self.provider.as_bytes());
        hash.update([0]);
        hash.update(self.fetched_at.0.to_be_bytes());
        hash.update([self.completeness as u8]);
        let mut definitions: Vec<&DefinitionUpload> = self.achievements.iter().collect();
        definitions.sort_by(|left, right| left.api_name.cmp(&right.api_name));
        for definition in definitions {
            let pictures = definition.pictures();
            for field in [
                &Some(definition.api_name.clone()),
                &definition.title,
                &definition.description,
                &pictures.locked_hash,
                &pictures.locked_mime,
                &pictures.locked_url,
                &pictures.unlocked_hash,
                &pictures.unlocked_mime,
                &pictures.unlocked_url,
                &pictures.unlocked_identifier,
            ] {
                hash.update(field.as_deref().unwrap_or_default().as_bytes());
                hash.update([0]);
            }
            hash.update([u8::from(definition.hidden.unwrap_or(false))]);
            hash.update(definition.rarity.unwrap_or(-1.0).to_be_bytes());
        }
        hex::encode(hash.finalize())
    }
}

#[derive(Debug, Deserialize)]
pub struct Lookup {
    pub games: Vec<GameRef>,
}

impl Lookup {
    /// The requested games in order, without repetitions.
    pub fn games(self) -> Result<Vec<GameRef>> {
        if self.games.len() > MAX_LOOKUPS {
            return Err(Error::bad_request(
                "too_many_games",
                format!("at most {MAX_LOOKUPS} games may be requested"),
            ));
        }
        let mut seen = HashSet::new();
        let mut games = self.games;
        for game in &games {
            game.check()?;
        }
        games.retain(|game| seen.insert(game.clone()));
        Ok(games)
    }
}

pub fn check_language(language: &str) -> Result<()> {
    let valid = (1..=32).contains(&language.len())
        && language.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'));
    if valid { Ok(()) } else { Err(Error::bad_request("invalid_language", "language is invalid")) }
}

pub fn check_key(key: &str) -> Result<()> {
    if key.is_empty() || key.len() > MAX_KEY || key.chars().any(char::is_control) {
        return Err(Error::bad_request(
            "invalid_achievement_key",
            "achievement key is empty, too long, or contains a control character",
        ));
    }
    Ok(())
}

pub fn check_sha256(hash: &str) -> Result<()> {
    let valid = hash.len() == 64 && hash.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'));
    if valid {
        Ok(())
    } else {
        Err(Error::bad_request("invalid_sha256", "sha256 must be 64 lowercase hexadecimal characters"))
    }
}

fn check_asset(hash: &Option<String>, mime: &Option<String>) -> Result<()> {
    match (hash, mime) {
        (None, None) => Ok(()),
        (Some(hash), Some(mime)) => {
            check_sha256(hash)?;
            super::assets::check_mime(mime).map(|_| ())
        }
        _ => Err(Error::bad_request(
            "invalid_asset_reference",
            "asset hash and mime_type must be provided together",
        )),
    }
}

/// The file name at the end of a Steam image address.
pub fn identifier_in(url: &str) -> Option<String> {
    let url = Url::parse(url).ok()?;
    let name = url.path_segments()?.next_back()?;
    is_identifier(name).then(|| name.to_owned())
}

pub fn is_identifier(name: &str) -> bool {
    name.rsplit_once('.').is_some_and(|(stem, extension)| {
        (1..=128).contains(&stem.len())
            && stem.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
            && ["jpg", "jpeg", "png"].contains(&extension.to_ascii_lowercase().as_str())
    })
}

const STEAM_IMAGE_HOSTS: [&str; 6] = [
    "shared.steamstatic.com",
    "shared.akamai.steamstatic.com",
    "shared.cloudflare.steamstatic.com",
    "shared.fastly.steamstatic.com",
    "cdn.cloudflare.steamstatic.com",
    "steamcdn-a.akamaihd.net",
];

/// Only achievement images of the right app on Steam's own hosts, so an
/// upload can never make this server fetch anything else.
pub fn is_steam_image(url: &str, app_id: &str) -> bool {
    let Ok(url) = Url::parse(url) else { return false };
    let path: Vec<&str> = url.path_segments().map(Iterator::collect).unwrap_or_default();
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.fragment().is_none()
        && url.port().is_none()
        && url.host_str().is_some_and(|host| STEAM_IMAGE_HOSTS.contains(&host))
        && matches!(path[..], ["community_assets", "images", "apps", app, name]
            | ["steamcommunity", "public", "images", "apps", app, name]
            if app == app_id && is_identifier(name))
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    #[test]
    fn timestamps_are_rfc_3339_or_milliseconds() {
        let read = |value: serde_json::Value| {
            serde_json::from_value::<Moment>(value).ok().map(|moment| moment.0)
        };
        for (text, expected) in [
            ("2026-09-19T00:00:00Z", Some(1_789_776_000_000)),
            ("2026-09-19T00:00:00.123456789Z", Some(1_789_776_000_123)),
            ("2026-09-19T02:00:00+02:00", Some(1_789_776_000_000)),
            ("2026-09-19t00:00:00z", Some(1_789_776_000_000)),
            ("1970-01-01T00:00:00Z", Some(0)),
            ("1969-12-31T23:59:59.999Z", None),
            ("2026-09-19T00:00Z", None),
            ("2026-09-19T00:00:00", None),
            ("2026-02-30T00:00:00Z", None),
            (" 2026-09-19T00:00:00Z", None),
        ] {
            assert_eq!(read(json!(text)), expected, "{text}");
        }
        assert_eq!(read(json!(1_789_776_000_000_i64)), Some(1_789_776_000_000));
        assert_eq!(read(json!(-1)), None);
    }

    #[test]
    fn only_steams_own_achievement_images_are_accepted() {
        let path = "community_assets/images/apps/480/winner.jpg";
        for host in STEAM_IMAGE_HOSTS {
            for path in [path, "steamcommunity/public/images/apps/480/winner.jpg"] {
                assert!(is_steam_image(&format!("https://{host}/{path}"), "480"));
            }
        }
        let host = STEAM_IMAGE_HOSTS[0];
        for url in [
            format!("http://{host}/{path}"),
            format!("https://{host}/{path}?x=1"),
            format!("https://{host}:8443/{path}"),
            format!("https://user@{host}/{path}"),
            format!("https://evil.example/{path}"),
            format!("https://{host}/community_assets/images/apps/481/winner.jpg"),
            format!("https://{host}/community_assets/images/apps/480/..%2fwinner.jpg"),
            format!("https://{host}/community_assets/images/apps/480/winner.svg"),
            format!("https://{host}/other_assets/images/apps/480/winner.jpg"),
            format!("https://{host}/steamcommunity/public/images/apps/481/winner.jpg"),
        ] {
            assert!(!is_steam_image(&url, "480"), "{url}");
        }
    }

    #[test]
    fn the_digest_recipe_is_fixed() {
        let upload = |value| serde_json::from_value::<CatalogUpload>(value).unwrap();
        let hash = "a".repeat(64);
        let flat = upload(json!({
            "provider": "krotrek", "fetchedAt": "2026-09-19T00:00:00Z", "completeness": "complete",
            "achievements": [
                { "apiName": "B", "rarityPercent": 2.5 },
                { "apiName": "A", "displayName": "Alpha", "hidden": true,
                  "lockedAssetSha256": hash, "lockedAssetMimeType": "image/png" },
            ],
        }));
        let nested = upload(json!({
            "provenance": "krotrek", "fetchedAt": 1_789_776_000_000_i64, "completeness": "complete",
            "definitions": [
                { "api_name": "A", "title": "Alpha", "hidden": true,
                  "locked_asset": { "sha256": hash, "mime_type": "image/png" } },
                { "api_name": "B", "rarity": 2.5 },
            ],
        }));
        assert_eq!(flat.digest(), nested.digest());
        assert_eq!(flat.digest(), DIGEST);
    }

    /// Computed independently from Krollect's recipe for the same catalogue.
    const DIGEST: &str = "eadd89380cbe9341af211a30f3744b59e54893efc19878743bf278804a738d73";
}
