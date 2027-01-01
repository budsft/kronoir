//! Everything finished or dropped, oldest first.

use serde::Serialize;

use crate::{
    activity::ActivitySummary,
    db::Db,
    domain::media::{Media, Status},
    error::Result,
    progress::{self, Viewer},
};

#[derive(Debug, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts"))]
#[serde(rename_all = "camelCase")]
pub struct JourneyItem {
    pub media: Media,
    pub id: i64,
    pub title: String,
    pub image_url: Option<String>,
    pub tint: Option<String>,
    /// Always `finished` or `dropped`.
    pub status: Status,
    pub occurred_at: i64,
    pub released_on: Option<String>,
    pub activity: Option<ActivitySummary>,
}

pub async fn items(db: &Db, media: Media, viewer: &Viewer) -> Result<Vec<JourneyItem>> {
    let mut items: Vec<_> =
        progress::tracked(db, Some(media), &[Status::Finished, Status::Dropped], viewer)
            .await?
            .into_iter()
            .filter_map(|item| {
                Some(JourneyItem {
                    media: item.media,
                    id: item.id,
                    title: item.title,
                    image_url: item.image_url,
                    tint: item.tint,
                    status: item.status,
                    occurred_at: item.completed_at?,
                    released_on: item.released_on,
                    activity: item.activity,
                })
            })
            .collect();
    items.sort_by(|left, right| {
        left.occurred_at.cmp(&right.occurred_at).then_with(|| left.title.cmp(&right.title))
    });
    Ok(items)
}
