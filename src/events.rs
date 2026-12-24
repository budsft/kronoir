//! Tells open browsers what changed, so they refetch only that.

use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde::Serialize;
use tokio::sync::broadcast;

use crate::{clock::now_ms, domain::media::Media};

#[derive(Debug, Clone, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export, export_to = "types.ts", rename = "ServerEvent"))]
#[serde(tag = "type", rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Event {
    /// A timeline season or month has new titles or finished syncing.
    Window {
        media: Media,
        year: i16,
        period: u8,
    },
    /// Metadata of these titles changed.
    Titles {
        media: Media,
        ids: Vec<i64>,
    },
    /// A status or review changed.
    Library {
        media: Media,
    },
    /// New play sessions, unlocks or achievement lists.
    Activity,
    Settings,
    /// A job started, progressed or finished.
    Jobs,
    /// Events were missed; refetch everything on screen.
    Resync,
    /// The first message of a connection. Its number is that of the last
    /// event before it, which tells the browser whether it missed any.
    Connected,
}

/// Numbers every event. They start at the current time, so that a number
/// from before a restart never fits.
#[derive(Clone)]
pub struct Events {
    sender: broadcast::Sender<(i64, Event)>,
    last: Arc<Mutex<i64>>,
}

impl Default for Events {
    fn default() -> Self {
        Self { sender: broadcast::channel(256).0, last: Arc::new(Mutex::new(now_ms())) }
    }
}

impl Events {
    fn lock(&self) -> MutexGuard<'_, i64> {
        self.last.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Nobody listening is normal, so a send never fails.
    pub fn send(&self, event: Event) {
        let mut last = self.lock();
        *last += 1;
        // Still locked, so that events arrive in the order of their numbers.
        let _ = self.sender.send((*last, event));
    }

    /// The number of the last event.
    pub fn last(&self) -> i64 {
        *self.lock()
    }

    /// Everything from now on, and the number of the last event before that.
    pub fn subscribe(&self) -> (i64, broadcast::Receiver<(i64, Event)>) {
        let last = self.lock();
        (*last, self.sender.subscribe())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_listener_knows_where_it_came_in() {
        let events = Events::default();
        let start = events.last();
        events.send(Event::Settings);
        let (last, mut receiver) = events.subscribe();
        assert_eq!(last, start + 1);
        events.send(Event::Jobs);
        assert!(matches!(receiver.recv().await, Ok((number, Event::Jobs)) if number == last + 1));
        assert_eq!(events.last(), last + 1);
    }
}
