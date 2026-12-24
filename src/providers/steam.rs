//! Review totals and app identities from Steam.

use std::{collections::HashMap, time::Duration};

use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    gate::{Lane, Limits},
    igdb::plain,
    steamhunters::file_name,
    transport::{ProviderError, Transport, lenient_list, or_default},
};
use crate::steam_reviews::{SteamExact, SteamPeriod, SteamSummary};

/// Most apps in one request.
pub const BATCH: usize = 50;
const RECENT: i64 = 30 * 24 * 60 * 60;

pub struct Steam {
    api: Transport,
    store: Transport,
    api_base: String,
    store_base: String,
}

/// The totals the store shows for an app.
pub struct Totals {
    pub summary: SteamSummary,
    /// Free games count every review, others only those of Steam buyers.
    pub counts_all_purchases: bool,
}

impl Steam {
    pub fn new(http: reqwest::Client, api_base: String, store_base: String) -> Self {
        let api = Limits { spacing: Duration::from_millis(100), per_minute: None, open: 4 };
        // The store allows about 200 requests in five minutes.
        let store = Limits { spacing: Duration::from_millis(400), per_minute: Some(35), open: 2 };
        Self {
            api: Transport::new("Steam", http.clone(), api, Duration::from_secs(12)),
            store: Transport::new("Steam", http, store, Duration::from_secs(10)),
            api_base,
            store_base,
        }
    }

    async fn call<T: serde::de::DeserializeOwned>(
        &self,
        lane: Lane,
        method: &str,
        input: Value,
    ) -> Result<T, ProviderError> {
        #[derive(Deserialize)]
        struct Wrapped<T> {
            response: T,
        }
        let url = format!("{}/{method}/v1/", self.api_base);
        let input = input.to_string();
        let answer: Wrapped<T> =
            self.api.json(lane, || self.api.http.get(&url).query(&[("input_json", &input)])).await?;
        Ok(answer.response)
    }

    /// All-time totals of up to [`BATCH`] apps in one request. Apps Steam does
    /// not know are absent.
    pub async fn totals(&self, lane: Lane, app_ids: &[i64]) -> Result<Vec<Totals>, ProviderError> {
        let ids: Vec<Value> = app_ids.iter().take(BATCH).map(|id| json!({ "appid": id })).collect();
        let input = json!({
            "ids": ids,
            "context": { "language": "english", "country_code": "US" },
            "data_request": { "include_reviews": true },
        });
        let items: Items = self.call(lane, "IStoreBrowseService/GetItems", input).await?;
        Ok(items.store_items.into_iter().filter_map(Item::totals).collect())
    }

    /// Exact counts, all-time and for the last 30 days.
    pub async fn exact(
        &self,
        lane: Lane,
        app_id: i64,
        counts_all_purchases: bool,
        now: i64,
    ) -> Result<SteamExact, ProviderError> {
        // Steam ignores the enum names, so these are the numbers.
        let input = json!({
            "appid": app_id,
            "languages": ["all"],
            "review_type": 0,
            "purchase_type": i32::from(counts_all_purchases),
            "num_per_page": 1,
            // Sorting by date avoids a widening search for helpful reviews.
            "filter": 1,
        });
        let mut recent = input.clone();
        recent["date_range_start"] = json!(now / 1000 - RECENT);
        recent["date_range_end"] = json!(now / 1000);
        let method = "IUserReviewsService/GetAppReviews";
        let (overall, recent) = tokio::try_join!(
            self.call::<Reviews>(lane, method, input),
            self.call::<Reviews>(lane, method, recent),
        )?;
        Ok(SteamExact { overall: overall.query_summary.into(), recent: recent.query_summary.into() })
    }

    /// Achievement keys with the file names of their pictures.
    pub async fn achievement_icons(
        &self,
        lane: Lane,
        app_id: &str,
        language: &str,
    ) -> Result<Vec<(String, String)>, ProviderError> {
        #[derive(Deserialize)]
        struct Answer {
            response: List,
        }
        #[derive(Deserialize)]
        struct List {
            #[serde(default, deserialize_with = "lenient_list")]
            achievements: Vec<Achievement>,
        }
        #[derive(Deserialize)]
        struct Achievement {
            internal_name: String,
            icon: String,
        }
        let url = format!("{}/IPlayerService/GetGameAchievements/v1/", self.api_base);
        let query = [("appid", app_id), ("language", language), ("format", "json")];
        let answer: Answer = self.api.json(lane, || self.api.http.get(&url).query(&query)).await?;
        Ok(answer
            .response
            .achievements
            .into_iter()
            .filter_map(|achievement| Some((achievement.internal_name, file_name(&achievement.icon)?)))
            .collect())
    }

    /// The app that an id leads to, if it carries the expected name. Old and
    /// regional ids redirect to the current one.
    pub async fn canonical(
        &self,
        lane: Lane,
        app_id: i64,
        name: &str,
    ) -> Result<Option<i64>, ProviderError> {
        #[derive(Deserialize)]
        struct Entry {
            success: bool,
            data: Option<App>,
        }
        #[derive(Deserialize)]
        struct App {
            name: String,
            steam_appid: i64,
        }
        let url = format!("{}/api/appdetails", self.store_base);
        let id = app_id.to_string();
        let mut entries: HashMap<String, Entry> = self
            .store
            .json(lane, || {
                self.store.http.get(&url).query(&[
                    ("appids", id.as_str()),
                    ("l", "english"),
                    ("filters", "basic"),
                ])
            })
            .await?;
        let app = entries.remove(&id).filter(|entry| entry.success).and_then(|entry| entry.data);
        Ok(app
            .filter(|app| plain(&app.name) == plain(name) && app.steam_appid > 0)
            .map(|app| app.steam_appid))
    }
}

#[derive(Deserialize)]
struct Items {
    #[serde(default, deserialize_with = "lenient_list")]
    store_items: Vec<Item>,
}

#[derive(Deserialize)]
struct Item {
    appid: i64,
    success: i64,
    reviews: Option<ItemReviews>,
}

#[derive(Deserialize)]
struct ItemReviews {
    summary_filtered: Option<ReviewSummary>,
    #[serde(default, deserialize_with = "or_default")]
    counts_all_purchases: bool,
}

#[derive(Deserialize)]
struct ReviewSummary {
    review_count: i64,
    percent_positive: i64,
    review_score: i64,
    review_score_label: String,
}

impl Item {
    fn totals(self) -> Option<Totals> {
        let reviews = self.reviews?;
        let summary = reviews.summary_filtered?;
        let valid = self.success == 1
            && self.appid > 0
            && summary.review_count >= 0
            && (0..=100).contains(&summary.percent_positive)
            && (0..=9).contains(&summary.review_score);
        valid.then(|| Totals {
            summary: SteamSummary {
                app_id: self.appid,
                total: summary.review_count,
                percent: (summary.review_count > 0).then_some(summary.percent_positive),
                score: summary.review_score,
                label: summary.review_score_label,
            },
            counts_all_purchases: reviews.counts_all_purchases,
        })
    }
}

#[derive(Deserialize)]
struct Reviews {
    query_summary: QuerySummary,
}

#[derive(Deserialize)]
struct QuerySummary {
    review_score: i64,
    review_score_desc: String,
    total_positive: i64,
    total_negative: i64,
    total_reviews: i64,
}

impl From<QuerySummary> for SteamPeriod {
    fn from(summary: QuerySummary) -> Self {
        Self {
            positive: summary.total_positive,
            negative: summary.total_negative,
            total: summary.total_reviews,
            score: summary.review_score,
            label: summary.review_score_desc,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn store_items_give_totals() {
        let items: Items = serde_json::from_value(json!({ "store_items": [
            { "appid": 588650, "success": 1, "reviews": { "summary_filtered": {
                "review_count": 150_000, "percent_positive": 97, "review_score": 9, "review_score_label": "Overwhelmingly Positive" } } },
            { "appid": 730, "success": 1, "reviews": { "counts_all_purchases": true, "summary_filtered": {
                "review_count": 0, "percent_positive": 0, "review_score": 0, "review_score_label": "No user reviews" } } },
            { "appid": 5, "success": 8 },
            { "appid": 6, "success": 1, "reviews": { "summary_filtered": {
                "review_count": 1, "percent_positive": 700, "review_score": 9, "review_score_label": "?" } } },
        ] }))
        .unwrap();
        let totals: Vec<_> = items.store_items.into_iter().filter_map(Item::totals).collect();
        assert_eq!(totals.len(), 2);
        assert_eq!((totals[0].summary.total, totals[0].summary.percent), (150_000, Some(97)));
        assert!(!totals[0].counts_all_purchases && totals[1].counts_all_purchases);
        assert_eq!(totals[1].summary.percent, None);
    }
}
