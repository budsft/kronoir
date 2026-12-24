use std::{convert::Infallible, time::Duration};

use axum::{
    extract::State,
    response::sse::{self, KeepAlive, Sse},
};
use futures_util::{Stream, StreamExt, stream};
use tokio_stream::wrappers::BroadcastStream;

use crate::{auth::Owner, events::Event, state::AppState};

/// Browsers reconnect by themselves, which also re-checks the session.
const LIFETIME: Duration = Duration::from_secs(15 * 60);

pub async fn follow(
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
    let (last, receiver) = app.events.subscribe();
    let numbers = app.events.clone();
    // The receiver only fails when it was too slow and events were dropped.
    let news = BroadcastStream::new(receiver)
        .map(move |event| event.unwrap_or_else(|_| (numbers.last(), Event::Resync)));
    let events = stream::iter([(last, Event::Connected)])
        .chain(news)
        .filter_map(async |(number, event)| {
            sse::Event::default().id(number.to_string()).json_data(event).ok().map(Ok)
        })
        .take_until(Box::pin(ended));
    Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(20)))
}
