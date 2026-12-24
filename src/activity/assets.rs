//! Uploaded achievement pictures, stored under the hash of their content.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;
use uuid::Uuid;

use super::upload::check_sha256;
use crate::{
    clock::now_ms,
    db::Db,
    error::{Error, Result},
};

pub const MAX_ASSET: usize = 512 * 1024;

pub struct Asset {
    pub mime: &'static str,
    pub bytes: Vec<u8>,
}

#[derive(Clone)]
pub struct Assets {
    db: Db,
    root: PathBuf,
}

const MIMES: [&str; 5] = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];

pub fn check_mime(mime: &str) -> Result<&'static str> {
    MIMES.into_iter().find(|known| *known == mime).ok_or_else(|| {
        Error::bad_request("unsupported_mime_type", "only supported image mime types may be stored")
    })
}

/// The kind of image, judged by its first bytes.
pub fn sniff(bytes: &[u8]) -> Option<&'static str> {
    let at = |range: std::ops::Range<usize>| bytes.get(range).unwrap_or_default();
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        Some("image/jpeg")
    } else if at(0..4) == b"RIFF" && at(8..12) == b"WEBP" {
        Some("image/webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if at(4..8) == b"ftyp" && matches!(at(8..12), b"avif" | b"avis") {
        Some("image/avif")
    } else {
        None
    }
}

fn hash_of(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

impl Assets {
    pub async fn open(db: Db, root: PathBuf) -> Result<Self> {
        tokio::fs::create_dir_all(&root)
            .await
            .map_err(|error| Error::internal("could not create the asset directory", error))?;
        Ok(Self { db, root })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Only call this with a checked hash.
    pub fn path_of(&self, hash: &str) -> PathBuf {
        self.root.join(&hash[..2]).join(hash)
    }

    async fn known(&self, hash: &str) -> Result<Option<(String, i64)>> {
        Ok(sqlx::query_as("SELECT mime_type, byte_len FROM assets WHERE sha256 = ?1")
            .bind(hash)
            .fetch_optional(&self.db.read)
            .await?)
    }

    /// Whether a picture is stored and undamaged.
    pub async fn is_intact(&self, hash: &str) -> bool {
        matches!(self.read(hash).await, Ok(asset) if !asset.bytes.is_empty())
    }

    /// A quick look at the file's size, without reading it.
    pub async fn is_present(&self, hash: &str, length: i64) -> bool {
        tokio::fs::metadata(self.path_of(hash))
            .await
            .is_ok_and(|file| file.is_file() && file.len() as i64 == length)
    }

    pub async fn store(&self, hash: &str, mime: &str, bytes: &[u8]) -> Result<()> {
        check_sha256(hash)?;
        let mime = check_mime(mime)?;
        if bytes.is_empty() {
            return Err(Error::bad_request("empty_asset", "asset bytes must not be empty"));
        }
        if bytes.len() > MAX_ASSET {
            return Err(Error::PayloadTooLarge);
        }
        if sniff(bytes) != Some(mime) {
            return Err(Error::bad_request(
                "invalid_image",
                "asset bytes do not match the declared image mime type",
            ));
        }
        if hash_of(bytes) != hash {
            return Err(Error::bad_request(
                "asset_hash_mismatch",
                "asset bytes do not match the requested sha256",
            ));
        }
        self.write(hash, bytes)
            .await
            .map_err(|error| Error::internal("could not store an asset", error))?;
        let mut tx = self.db.write().await?;
        sqlx::query(
            "INSERT INTO assets(sha256, mime_type, byte_len, created_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(sha256) DO UPDATE SET mime_type = excluded.mime_type, byte_len = excluded.byte_len",
        )
        .bind(hash)
        .bind(mime)
        .bind(bytes.len() as i64)
        .bind(now_ms())
        .execute(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(())
    }

    /// Replaces the file in one step, so a reader never sees half of it.
    async fn write(&self, hash: &str, bytes: &[u8]) -> std::io::Result<()> {
        let path = self.path_of(hash);
        let directory = path.parent().unwrap_or(&self.root).to_owned();
        tokio::fs::create_dir_all(&directory).await?;
        if tokio::fs::read(&path).await.is_ok_and(|existing| existing == bytes) {
            return Ok(());
        }
        let temporary = directory.join(format!(".{hash}.{}.tmp", Uuid::new_v4()));
        let written = async {
            let mut file = tokio::fs::File::create(&temporary).await?;
            file.write_all(bytes).await?;
            file.sync_all().await?;
            tokio::fs::rename(&temporary, &path).await
        }
        .await;
        if written.is_err() {
            let _ = tokio::fs::remove_file(&temporary).await;
        }
        written
    }

    /// Reads a picture and checks that it is what its name says.
    pub async fn read(&self, hash: &str) -> Result<Asset> {
        check_sha256(hash)?;
        let missing = || Error::not_found("asset_not_found", "asset was not found");
        let (mime, length) = self.known(hash).await?.ok_or_else(missing)?;
        let bytes = match tokio::fs::read(self.path_of(hash)).await {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Err(missing()),
            Err(error) => return Err(Error::internal("could not read an asset", error)),
        };
        let mime = check_mime(&mime)?;
        if bytes.len() as i64 != length || hash_of(&bytes) != hash || sniff(&bytes) != Some(mime) {
            return Err(Error::internal("a stored asset is damaged", hash));
        }
        Ok(Asset { mime, bytes })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn images_are_recognised_by_their_first_bytes() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(sniff(&[0xff, 0xd8, 0xff, 0]), Some("image/jpeg"));
        assert_eq!(sniff(b"RIFF\0\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(sniff(b"\0\0\0\x20ftypavif"), Some("image/avif"));
        assert_eq!(sniff(b"<svg onload=alert(1)>"), None);
        assert_eq!(sniff(b""), None);
    }
}
