//! Backend library for Panelscribe.
//!
//! This crate has no Tauri dependency. Thus `cargo test` runs it alone.
//! The Tauri shell (`apps/desktop/src-tauri`) calls these functions from its commands.

pub mod app_info;
pub mod atomic;
pub mod errors;
pub mod ids;
pub mod paths;
pub mod read_text;
pub mod sidecar;

pub use app_info::{AppInfo, Platform, SidecarStatus};
pub use errors::{AdapterError, ErrorCode};

/// The name of the application.
pub const APP_NAME: &str = "Panelscribe";
