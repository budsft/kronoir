//! Tells open browsers what changed, so they refetch only that.

use serde::Serialize;
use tokio::sync::broadcast;

use crate::domain::media::Media;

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
}

#[derive(Clone)]
pub struct Events {
    sender: broadcast::Sender<Event>,
}

impl Default for Events {
    fn default() -> Self {
        Self { sender: broadcast::channel(256).0 }
    }
}

impl Events {
    /// Nobody listening is normal, so a send never fails.
    pub fn send(&self, event: Event) {
        let _ = self.sender.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<Event> {
        self.sender.subscribe()
    }
}
