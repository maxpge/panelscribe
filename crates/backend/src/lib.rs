//! Backend library for Panelscribe.
//!
//! This crate has no Tauri dependency. Thus `cargo test` runs it alone.
//! The Tauri shell (`apps/desktop/src-tauri`) calls these functions from its commands.
//! `docs/M1-DESIGN.md` gives the design of the project store (milestone M1). `docs/M3-DESIGN.md`,
//! Section 15, gives the backend parts of the section editor (milestone M3).

pub mod app_info;
pub mod appdata;
pub mod atomic;
pub mod bulk;
pub mod clock;
pub mod cloud;
pub mod conflicts;
pub mod editor_state;
pub mod errors;
pub mod events;
pub mod exclude;
pub mod hash;
pub mod history;
pub mod ids;
pub mod links;
pub mod names;
pub mod paths;
pub mod project_fs;
pub mod project_head;
pub mod read_text;
pub mod recovery;
pub mod session;
pub mod sidecar;
pub mod spelling;
#[doc(hidden)]
pub mod test_support;
pub mod trash;
pub mod types;
pub mod watcher;

pub use app_info::{AppInfo, Platform, SidecarStatus};
pub use errors::{AdapterError, ErrorCode};

/// The name of the application.
pub const APP_NAME: &str = "Panelscribe";
