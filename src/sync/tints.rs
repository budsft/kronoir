//! Finds the colour that lights a title's page, taken from its cover.

use std::{sync::Arc, time::Duration};

use futures_util::{StreamExt, stream};
use image::{DynamicImage, ImageReader};

use super::Sync;
use crate::{db::Db, domain::media::Media, error::Result, events::Event, titles};

const PARALLEL: usize = 4;
const MAX_IMAGE: usize = 6 * 1024 * 1024;

impl Sync {
    /// Finds the colours of covers that have none yet or that changed.
    pub(super) async fn tint(self: &Arc<Self>, media: Media, ids: &[i64]) {
        let missing = match titles::untinted(&self.db, media, ids).await {
            Ok(missing) if !missing.is_empty() => missing,
            _ => return,
        };
        let done: usize = stream::iter(missing)
            .map(|(id, url)| async move {
                let tint = self.cover_tint(&url).await?;
                store(&self.db, media, id, &url, tint.as_deref()).await.ok()
            })
            .buffer_unordered(PARALLEL)
            .filter_map(async |stored| stored)
            .count()
            .await;
        if done > 0 {
            tracing::debug!(%media, done, "cover colours were found");
            self.events.send(Event::Library { media });
        }
    }

    /// `None` when the cover could not be loaded, so it is tried again later.
    async fn cover_tint(&self, url: &str) -> Option<Option<String>> {
        let Some(bytes) = self.load_image(&thumbnail(url), Duration::from_secs(10)).await? else {
            return Some(None);
        };
        tokio::task::spawn_blocking(move || tint_of(&bytes)).await.ok()
    }

    /// `None` when an image could not be loaded, and nothing in it when it is
    /// too large to be one.
    pub(super) async fn load_image(&self, url: &str, timeout: Duration) -> Option<Option<Vec<u8>>> {
        let mut response = self
            .images
            .get(url)
            .timeout(timeout)
            .send()
            .await
            .ok()
            .filter(|response| response.status().is_success())?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if bytes.len() + chunk.len() > MAX_IMAGE {
                return Some(None);
            }
            bytes.extend_from_slice(&chunk);
        }
        Some(Some(bytes))
    }
}

async fn store(db: &Db, media: Media, id: i64, source: &str, tint: Option<&str>) -> Result<()> {
    let mut tx = db.write().await?;
    sqlx::query("UPDATE titles SET tint = ?3, tint_source = ?4 WHERE media = ?1 AND external_id = ?2")
        .bind(media)
        .bind(id)
        .bind(tint)
        .bind(source)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}

/// The smallest version the provider offers; a colour needs few pixels.
fn thumbnail(url: &str) -> String {
    url.replace("/t/p/w500/", "/t/p/w92/").replace("/t_cover_big_2x/", "/t_cover_small/")
}

/// Reads an image, unless it would fill the memory.
pub(super) fn decode(bytes: &[u8]) -> Option<DynamicImage> {
    let mut reader = ImageReader::new(std::io::Cursor::new(bytes)).with_guessed_format().ok()?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(6000);
    limits.max_image_height = Some(6000);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    reader.decode().ok()
}

/// The most striking colour of an image as a CSS colour, or `None` if it is
/// not an image that can be read.
pub fn tint_of(bytes: &[u8]) -> Option<String> {
    let image = decode(bytes)?.thumbnail(48, 72).to_rgb8();

    // Hues are collected in 24 bins, weighted by how colourful a pixel is.
    let mut bins = [[0.0_f64; 4]; 24];
    let mut lightness = 0.0;
    for pixel in image.pixels() {
        let [l, a, b] = oklab(pixel.0);
        lightness += l;
        let chroma = a.hypot(b);
        if !(0.12..=0.95).contains(&l) || chroma < 0.02 {
            continue;
        }
        let hue = b.atan2(a).to_degrees().rem_euclid(360.0);
        let bin = &mut bins[((hue / 15.0) as usize).min(23)];
        for (sum, value) in bin.iter_mut().zip([l, a, b, 1.0]) {
            *sum += value * chroma;
        }
    }
    let count = f64::from(image.width() * image.height()).max(1.0);
    // Neighbouring bins count half, so a colour on a border is not split.
    let weight =
        |index: usize| bins[index][3] + (bins[(index + 1) % 24][3] + bins[(index + 23) % 24][3]) / 2.0;
    let best = (0..24).max_by(|left, right| weight(*left).total_cmp(&weight(*right)))?;
    if bins[best][3] / count < 0.002 {
        return Some(format!("oklch({:.3} 0 0)", lightness / count));
    }
    let [l, a, b, weight] = bins[best];
    let (l, a, b) = (l / weight, a / weight, b / weight);
    let hue = b.atan2(a).to_degrees().rem_euclid(360.0);
    Some(format!("oklch({l:.3} {:.3} {hue:.0})", a.hypot(b)))
}

/// sRGB to OKLab, after Björn Ottosson.
fn oklab(rgb: [u8; 3]) -> [f64; 3] {
    let [r, g, b] = rgb.map(|value| {
        let value = f64::from(value) / 255.0;
        if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) }
    });
    let l = (0.412_221_470_8 * r + 0.536_332_536_3 * g + 0.051_445_994_9 * b).cbrt();
    let m = (0.211_903_498_2 * r + 0.680_699_545_1 * g + 0.107_396_956_6 * b).cbrt();
    let s = (0.088_302_461_9 * r + 0.281_718_837_6 * g + 0.629_978_700_5 * b).cbrt();
    [
        0.210_454_255_3 * l + 0.793_617_785_0 * m - 0.004_072_046_8 * s,
        1.977_998_495_1 * l - 2.428_592_205_0 * m + 0.450_593_709_9 * s,
        0.025_904_037_1 * l + 0.782_771_766_2 * m - 0.808_675_766_0 * s,
    ]
}

#[cfg(test)]
mod tests {
    use image::{ImageFormat, Rgb, RgbImage};

    use super::*;

    fn png(draw: impl Fn(u32, u32) -> [u8; 3]) -> Vec<u8> {
        let image = RgbImage::from_fn(40, 60, |x, y| Rgb(draw(x, y)));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, ImageFormat::Png).unwrap();
        bytes.into_inner()
    }

    fn hue(tint: &str) -> f64 {
        tint.trim_end_matches(')').rsplit(' ').next().unwrap().parse().unwrap()
    }

    #[test]
    fn the_strongest_colour_wins_over_dark_and_grey_areas() {
        // Mostly black and grey, with a red figure.
        let tint = tint_of(&png(|x, y| match (x, y) {
            (10..=22, 15..=40) => [200, 30, 30],
            (_, 0..=30) => [8, 8, 10],
            _ => [120, 120, 122],
        }))
        .unwrap();
        assert!((15.0..40.0).contains(&hue(&tint)), "{tint}");
        let blue = tint_of(&png(|_, _| [30, 60, 200])).unwrap();
        assert!((255.0..275.0).contains(&hue(&blue)), "{blue}");
    }

    #[test]
    fn colourless_and_unreadable_images() {
        let grey = tint_of(&png(|x, _| [(x * 5) as u8; 3])).unwrap();
        assert!(grey.ends_with(" 0 0)"), "{grey}");
        assert_eq!(tint_of(b"<svg/>"), None);
    }

    #[test]
    fn small_versions_are_requested() {
        assert_eq!(
            thumbnail("https://image.tmdb.org/t/p/w500/a.jpg"),
            "https://image.tmdb.org/t/p/w92/a.jpg"
        );
        assert_eq!(thumbnail("https://example.test/cover.jpg"), "https://example.test/cover.jpg");
    }
}
