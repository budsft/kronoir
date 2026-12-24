use std::{convert::Infallible, time::Duration};

use axum::{
    extract::State,
    response::sse::{self, KeepAlive, Sse},
};
use futures_util::{Stream, StreamExt};
use tokio_stream::wrappers::BroadcastStream;

use crate::{auth::Owner, events::Event, state::AppState};

/// Browsers reconnect by themselves, which also re-checks the session.
const LIFETIME: Duration = Duration::from_secs(15 * 60);

pub async fn stream(
    State(app): State<AppState>,
    _owner: Owner,
) -> Sse<impl Stream<Item = Result<sse::Event, Infallible>>> {
    let shutdown = app.shutdown.clone();
    let ended = async move {
        tokio::select! {
            () = shutdown.cancelled() => {}
            () = tokio::time::sleep(LIFETIME) => {}
        }
    };
    let events = BroadcastStream::new(app.events.subscribe())
        .map(|event| event.unwrap_or(Event::Resync))
        .filter_map(async |event| sse::Event::default().json_data(event).ok().map(Ok))
        .take_until(Box::pin(ended));
    Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(20)))
}
