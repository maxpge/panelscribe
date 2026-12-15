//! The events of the application window and the close rule (`docs/M3-DESIGN.md`, Section 7.7).
//!
//! The backend receives `CloseRequested` for the main window. If a front end subscribed to the app
//! events, the backend stops the close and sends `{ "type": "closeRequested" }`. The front end saves its
//! files and calls `confirm_close`. With `close: false`, the window stays open. If no answer comes in
//! 10 s, the window closes. A second close request during the wait closes the window at once. With no
//! subscriber, the window closes at once.
//!
//! [`AppEvents`] is the state machine of this rule. It has no window, so the unit tests run it alone.

use std::collections::BTreeMap;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use serde::Serialize;

/// The time that the backend waits for `confirm_close`.
pub const CLOSE_TIMEOUT: Duration = Duration::from_secs(10);

/// An event of the application window.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AppEvent {
    /// The user wants to close the main window.
    CloseRequested,
}

/// A receiver of app events. `send` gives false if the receiver does not exist anymore. Then the
/// subscription ends.
pub type AppEventSink = Box<dyn Fn(AppEvent) -> bool + Send>;

/// What the window must do with a close request.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CloseDecision {
    /// Let the window close.
    Close,
    /// Stop the close and wait for `confirm_close`. After the timeout, call
    /// [`AppEvents::time_out`] with this number.
    Wait {
        /// The number of this close request.
        request: u64,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CloseState {
    /// No close request.
    Idle,
    /// The backend sent `closeRequested` and waits for the answer.
    Waiting(u64),
    /// The window closes. Each new close request passes.
    Closing,
}

struct Shared {
    sinks: BTreeMap<String, AppEventSink>,
    state: CloseState,
    requests: u64,
    next_id: u64,
}

/// The subscriptions to the app events and the state of the close rule.
#[derive(Clone)]
pub struct AppEvents {
    shared: Arc<Mutex<Shared>>,
    timeout: Duration,
}

impl std::fmt::Debug for AppEvents {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let shared = self.lock();
        formatter
            .debug_struct("AppEvents")
            .field("subscriptions", &shared.sinks.len())
            .field("state", &shared.state)
            .field("timeout", &self.timeout)
            .finish()
    }
}

impl Default for AppEvents {
    fn default() -> Self {
        AppEvents::new(CLOSE_TIMEOUT)
    }
}

impl AppEvents {
    /// A new state with the given time for the answer.
    pub fn new(timeout: Duration) -> Self {
        AppEvents {
            shared: Arc::new(Mutex::new(Shared {
                sinks: BTreeMap::new(),
                state: CloseState::Idle,
                requests: 0,
                next_id: 0,
            })),
            timeout,
        }
    }

    /// The time that the backend waits for `confirm_close`.
    pub fn timeout(&self) -> Duration {
        self.timeout
    }

    fn lock(&self) -> MutexGuard<'_, Shared> {
        self.shared
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Add a receiver. Return the subscription ID.
    pub fn subscribe(&self, sink: AppEventSink) -> String {
        let mut shared = self.lock();
        shared.next_id += 1;
        let id = format!("app-{:016x}", shared.next_id);
        shared.sinks.insert(id.clone(), sink);
        id
    }

    /// Remove a receiver. An unknown ID does nothing.
    pub fn unsubscribe(&self, subscription_id: &str) {
        self.lock().sinks.remove(subscription_id);
    }

    /// The number of receivers.
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn subscriber_count(&self) -> usize {
        self.lock().sinks.len()
    }

    /// Apply the close rule to a close request of the main window.
    pub fn close_requested(&self) -> CloseDecision {
        let mut shared = self.lock();
        match shared.state {
            CloseState::Closing => CloseDecision::Close,
            // A second close request during the wait closes the window at once.
            CloseState::Waiting(_) => {
                shared.state = CloseState::Closing;
                CloseDecision::Close
            }
            CloseState::Idle => {
                shared
                    .sinks
                    .retain(|_, sink| sink(AppEvent::CloseRequested));
                if shared.sinks.is_empty() {
                    return CloseDecision::Close;
                }
                shared.requests += 1;
                let request = shared.requests;
                shared.state = CloseState::Waiting(request);
                CloseDecision::Wait { request }
            }
        }
    }

    /// The answer of the front end (`confirm_close`). Return true if the caller must close the main
    /// window now. Without a close request, the answer does nothing.
    pub fn confirm(&self, close: bool) -> bool {
        let mut shared = self.lock();
        match (shared.state, close) {
            (CloseState::Waiting(_), true) => {
                shared.state = CloseState::Closing;
                true
            }
            (CloseState::Waiting(_), false) => {
                shared.state = CloseState::Idle;
                false
            }
            _ => false,
        }
    }

    /// The time for the answer to the request `request` ended. Return true if the caller must close
    /// the main window now: the request still waits for its answer.
    pub fn time_out(&self, request: u64) -> bool {
        let mut shared = self.lock();
        if shared.state == CloseState::Waiting(request) {
            shared.state = CloseState::Closing;
            true
        } else {
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn counting_sink(count: &Arc<AtomicUsize>, open: bool) -> AppEventSink {
        let count = Arc::clone(count);
        Box::new(move |event| {
            assert_eq!(event, AppEvent::CloseRequested);
            count.fetch_add(1, Ordering::SeqCst);
            open
        })
    }

    #[test]
    fn the_event_has_the_json_of_the_contract() {
        assert_eq!(
            serde_json::to_value(AppEvent::CloseRequested).unwrap(),
            serde_json::json!({ "type": "closeRequested" })
        );
    }

    #[test]
    fn with_no_subscriber_the_window_closes_at_once() {
        let events = AppEvents::default();
        assert_eq!(events.timeout(), CLOSE_TIMEOUT);
        assert_eq!(events.close_requested(), CloseDecision::Close);
        // A late answer does nothing.
        assert!(!events.confirm(true));
    }

    #[test]
    fn a_subscriber_stops_the_close_and_its_answer_closes_the_window() {
        let events = AppEvents::default();
        let count = Arc::new(AtomicUsize::new(0));
        events.subscribe(counting_sink(&count, true));
        assert_eq!(events.close_requested(), CloseDecision::Wait { request: 1 });
        assert_eq!(count.load(Ordering::SeqCst), 1);
        assert!(events.confirm(true));
        // The close of the window sends a new request. It passes.
        assert_eq!(events.close_requested(), CloseDecision::Close);
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn the_answer_false_keeps_the_window_open() {
        let events = AppEvents::default();
        let count = Arc::new(AtomicUsize::new(0));
        events.subscribe(counting_sink(&count, true));
        let CloseDecision::Wait { request } = events.close_requested() else {
            panic!("the close must wait");
        };
        assert!(!events.confirm(false));
        // The timer of the old request does nothing.
        assert!(!events.time_out(request));
        // The next close request asks again.
        assert_eq!(events.close_requested(), CloseDecision::Wait { request: 2 });
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn no_answer_in_time_closes_the_window() {
        let events = AppEvents::new(Duration::from_millis(5));
        let count = Arc::new(AtomicUsize::new(0));
        events.subscribe(counting_sink(&count, true));
        let CloseDecision::Wait { request } = events.close_requested() else {
            panic!("the close must wait");
        };
        assert!(!events.time_out(request + 1));
        assert!(events.time_out(request));
        assert!(!events.time_out(request));
        // A late answer does nothing.
        assert!(!events.confirm(false));
        assert_eq!(events.close_requested(), CloseDecision::Close);
    }

    #[test]
    fn a_second_request_during_the_wait_closes_the_window_at_once() {
        let events = AppEvents::default();
        let count = Arc::new(AtomicUsize::new(0));
        events.subscribe(counting_sink(&count, true));
        let CloseDecision::Wait { request } = events.close_requested() else {
            panic!("the close must wait");
        };
        assert_eq!(events.close_requested(), CloseDecision::Close);
        assert!(!events.time_out(request));
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_closed_receiver_ends_its_subscription() {
        let events = AppEvents::default();
        let count = Arc::new(AtomicUsize::new(0));
        events.subscribe(counting_sink(&count, false));
        assert_eq!(events.subscriber_count(), 1);
        // The only receiver does not exist anymore. Thus the window closes at once.
        assert_eq!(events.close_requested(), CloseDecision::Close);
        assert_eq!(events.subscriber_count(), 0);
        assert_eq!(count.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn an_unsubscribed_receiver_gets_no_event() {
        let events = AppEvents::default();
        let first = Arc::new(AtomicUsize::new(0));
        let second = Arc::new(AtomicUsize::new(0));
        let id = events.subscribe(counting_sink(&first, true));
        let other = events.subscribe(counting_sink(&second, true));
        assert_ne!(id, other);
        events.unsubscribe(&id);
        events.unsubscribe("unknown");
        assert!(matches!(
            events.close_requested(),
            CloseDecision::Wait { .. }
        ));
        assert_eq!(first.load(Ordering::SeqCst), 0);
        assert_eq!(second.load(Ordering::SeqCst), 1);
        assert!(format!("{events:?}").contains("subscriptions: 1"));
    }
}
