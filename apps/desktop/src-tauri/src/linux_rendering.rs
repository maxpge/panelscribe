//! Linux start-up settings for WebKitGTK on computers with the NVIDIA driver.
//!
//! With the NVIDIA driver, the DMA-BUF renderer of WebKitGTK can show an empty or a damaged window.
//! These variables turn off the DMA-BUF renderer and the explicit sync of the NVIDIA driver.
//! If the user sets a variable, the application does not change it.

use std::ffi::OsStr;
use std::path::Path;

/// The folder that exists when the system runs the NVIDIA kernel driver.
const NVIDIA_DRIVER_FOLDER: &str = "/proc/driver/nvidia";

/// The variables and their values for the NVIDIA driver.
pub const NVIDIA_VARIABLES: [(&str, &str); 2] = [
    ("WEBKIT_DISABLE_DMABUF_RENDERER", "1"),
    ("__NV_DISABLE_EXPLICIT_SYNC", "1"),
];

/// Return the variables to set. Return no variables if the NVIDIA driver is not present.
/// If the environment already has a variable, do not return it.
pub fn variables_to_set(
    nvidia_present: bool,
    is_set: impl Fn(&str) -> bool,
) -> Vec<(&'static str, &'static str)> {
    if !nvidia_present {
        return Vec::new();
    }
    NVIDIA_VARIABLES
        .into_iter()
        .filter(|(name, _)| !is_set(name))
        .collect()
}

/// Set the variables for the NVIDIA driver.
///
/// Call this function at the start of `main`, before Tauri starts and before other threads exist.
#[allow(unsafe_code)]
pub fn apply() {
    let nvidia_present = Path::new(NVIDIA_DRIVER_FOLDER).exists();
    let is_set = |name: &str| std::env::var_os(OsStr::new(name)).is_some();
    for (name, value) in variables_to_set(nvidia_present, is_set) {
        // SAFETY: In Rust 2024, `set_var` is unsafe, because a different thread can read
        // the environment at the same time. This function runs at the start of `main`.
        // At that time, no other thread exists. Tauri and WebKitGTK read the variables later.
        unsafe { std::env::set_var(name, value) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_variables_without_the_nvidia_driver() {
        assert!(variables_to_set(false, |_| false).is_empty());
    }

    #[test]
    fn both_variables_with_the_nvidia_driver() {
        assert_eq!(variables_to_set(true, |_| false), NVIDIA_VARIABLES.to_vec());
    }

    #[test]
    fn a_variable_that_the_user_set_does_not_change() {
        let result = variables_to_set(true, |name| name == "WEBKIT_DISABLE_DMABUF_RENDERER");
        assert_eq!(result, vec![("__NV_DISABLE_EXPLICIT_SYNC", "1")]);
        assert!(variables_to_set(true, |_| true).is_empty());
    }
}
