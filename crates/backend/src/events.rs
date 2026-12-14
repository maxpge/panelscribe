//! The receivers of project events.
//!
//! The Tauri shell wraps a `tauri::ipc::Channel` in an [`EventSink`]. Tests use [`CollectingSink`].

use std::sync::{Arc, Mutex};

pub use crate::types::ProjectEvent;

/// A receiver of project events.
pub trait EventSink: Send + Sync {
    /// Send one event. Return false if the receiver does not exist now. Then the session removes the
    /// subscription.
    fn send(&self, event: &ProjectEvent) -> bool;
}

/// A sink that keeps all events in memory. For tests and for the helper program.
#[derive(Clone, Debug, Default)]
pub struct CollectingSink {
    events: Arc<Mutex<Vec<ProjectEvent>>>,
}

impl CollectingSink {
    /// A copy of all events in send order.
    pub fn events(&self) -> Vec<ProjectEvent> {
        self.lock().clone()
    }

    /// Remove all events and return them.
    pub fn take(&self) -> Vec<ProjectEvent> {
        std::mem::take(&mut *self.lock())
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, Vec<ProjectEvent>> {
        self.events
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

impl EventSink for CollectingSink {
    fn send(&self, event: &ProjectEvent) -> bool {
        self.lock().push(event.clone());
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collecting_sink_keeps_the_send_order() {
        let sink = CollectingSink::default();
        let clone = sink.clone();
        for id in ["a", "b"] {
            assert!(sink.send(&ProjectEvent::Rescan {
                session_id: id.into()
            }));
        }
        let events = clone.take();
        assert_eq!(
            events,
            vec![
                ProjectEvent::Rescan {
                    session_id: "a".into()
                },
                ProjectEvent::Rescan {
                    session_id: "b".into()
                }
            ]
        );
        assert!(sink.events().is_empty());
    }
}
