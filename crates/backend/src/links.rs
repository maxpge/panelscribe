//! The rules for links and for the navigation of the window (`docs/M3-DESIGN.md`, rules S3 and S4).
//!
//! The parse uses the `url` crate. It follows the WHATWG URL standard, as `new URL()` of the front end
//! and the mock adapter. A host with Unicode characters becomes its `xn--` form.

use url::Url;

use crate::errors::AdapterError;

/// The maximum length of a URL for `open_external_link`, in UTF-16 code units (the length of the
/// JavaScript string).
pub const MAX_URL_LENGTH: usize = 2048;

/// The schemes that `open_external_link` accepts.
pub const EXTERNAL_SCHEMES: [&str; 3] = ["http", "https", "mailto"];

/// Check a URL for `open_external_link` (rule S3). Return the parsed URL. The caller opens
/// `url.as_str()`, never the given text.
///
/// The URL must be an `http`, `https` or `mailto` URL of [`MAX_URL_LENGTH`] or less. An `http` or
/// `https` URL must have a host. A URL with a user name or a password is refused, because the text
/// before `@` can hide the real host (`https://example.org@other.example`). Other URLs give
/// `link.invalid`.
pub fn check_external_url(text: &str) -> Result<Url, AdapterError> {
    let invalid = || AdapterError::link_invalid(text);
    if text.encode_utf16().count() > MAX_URL_LENGTH {
        return Err(invalid());
    }
    let url = Url::parse(text).map_err(|_| invalid())?;
    if !EXTERNAL_SCHEMES.contains(&url.scheme()) {
        return Err(invalid());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(invalid());
    }
    if url.scheme() != "mailto" && url.host_str().is_none_or(str::is_empty) {
        return Err(invalid());
    }
    Ok(url)
}

/// True if the main window can go to this address (rule S4). Only the addresses of the application
/// are permitted:
///
/// - `tauri://localhost` (macOS and Linux) and `http://tauri.localhost` or `https://tauri.localhost`
///   (Windows), the custom protocol of Tauri for the built front end;
/// - the origin of `dev_url`, the Vite server of `tauri dev`. Only a debug build gives a `dev_url`.
///
/// Each other address, for example `https://example.org`, `file:`, `data:` or `javascript:`, is refused.
pub fn is_app_address(url: &Url, dev_url: Option<&Url>) -> bool {
    let host = url.host_str().unwrap_or("");
    let application = match url.scheme() {
        "tauri" => host == "localhost",
        "http" | "https" => host == "tauri.localhost",
        _ => false,
    };
    if application && url.username().is_empty() && url.password().is_none() {
        return true;
    }
    dev_url.is_some_and(|dev| {
        dev.origin().is_tuple() && dev.origin() == url.origin() && url.username().is_empty()
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;

    fn accepted(text: &str) -> String {
        check_external_url(text)
            .unwrap_or_else(|error| panic!("{text} was refused: {error:?}"))
            .as_str()
            .to_owned()
    }

    fn refused(text: &str) {
        let error = check_external_url(text).expect_err(text);
        assert_eq!(error.code, ErrorCode::LinkInvalid, "{text}");
        assert_eq!(error.message_key, "error.link_invalid");
    }

    #[test]
    fn each_permitted_scheme_is_accepted() {
        assert_eq!(accepted("https://example.org"), "https://example.org/");
        assert_eq!(
            accepted("http://example.org/a?b=1#c"),
            "http://example.org/a?b=1#c"
        );
        assert_eq!(
            accepted("HTTPS://Example.ORG/Path"),
            "https://example.org/Path"
        );
        assert_eq!(
            accepted("mailto:someone@example.org"),
            "mailto:someone@example.org"
        );
        assert_eq!(
            accepted("https://doi.org/10.1000/xyz123"),
            "https://doi.org/10.1000/xyz123"
        );
    }

    #[test]
    fn other_schemes_are_refused() {
        for text in [
            "javascript:alert(1)",
            "JavaScript:alert(1)",
            "data:text/html,<script>alert(1)</script>",
            "file:///etc/passwd",
            "vbscript:x",
            "ftp://example.org/file",
            "tauri://localhost/index.html",
            "about:blank",
            "blob:https://example.org/1",
            "ssh://example.org",
        ] {
            refused(text);
        }
    }

    #[test]
    fn texts_that_are_not_absolute_urls_are_refused() {
        for text in [
            "",
            "example.org",
            "/a/b",
            "//example.org",
            "https://",
            "mailto",
        ] {
            refused(text);
        }
    }

    #[test]
    fn extra_slashes_follow_the_url_standard() {
        // The URL standard skips the extra slashes of a special scheme, as new URL() does.
        assert_eq!(accepted("http:///example.org/a"), "http://example.org/a");
    }

    #[test]
    fn spaces_follow_the_url_standard() {
        // Spaces and control characters at the two ends go away, as with new URL().
        assert_eq!(
            accepted("  https://example.org/a  "),
            "https://example.org/a"
        );
        // A space in the path becomes %20.
        assert_eq!(
            accepted("https://example.org/a b"),
            "https://example.org/a%20b"
        );
        // A tab or a line break in the URL goes away. Thus "java\nscript:" is "javascript:".
        refused("java\nscript:alert(1)");
        refused(" javascript:alert(1)");
        // A space in the host or in the scheme is not valid.
        refused("https://exa mple.org");
        refused("ht tps://example.org");
    }

    #[test]
    fn the_length_limit_counts_utf16_code_units() {
        let base = "https://example.org/";
        let at_limit = format!("{base}{}", "a".repeat(MAX_URL_LENGTH - base.len()));
        assert_eq!(at_limit.len(), MAX_URL_LENGTH);
        accepted(&at_limit);
        refused(&format!("{at_limit}a"));
        // One emoji is two UTF-16 code units.
        let emoji = format!(
            "{base}{}",
            "\u{1F600}".repeat((MAX_URL_LENGTH - base.len()) / 2 + 1)
        );
        assert!(emoji.chars().count() < MAX_URL_LENGTH);
        refused(&emoji);
    }

    #[test]
    fn a_user_name_or_a_password_is_refused() {
        refused("https://user@example.org/");
        refused("https://user:secret@example.org/");
        refused("https://:secret@example.org/");
        refused("https://example.org@evil.example/");
    }

    #[test]
    fn an_international_host_gives_its_ascii_form() {
        assert_eq!(
            accepted("https://bücher.example/"),
            "https://xn--bcher-kva.example/"
        );
        // A Cyrillic "а" (U+0430) in place of the Latin "a" shows as a different host.
        assert_eq!(
            accepted("https://\u{0430}pple.com/"),
            "https://xn--pple-43d.com/"
        );
    }

    #[test]
    fn the_error_has_the_first_200_characters_of_the_url() {
        let text = format!("javascript:{}", "x".repeat(400));
        let error = check_external_url(&text).unwrap_err();
        let value = error.params.get("url").unwrap();
        assert_eq!(value, &text.chars().take(200).collect::<String>().into());
    }

    #[test]
    fn the_window_goes_only_to_the_addresses_of_the_application() {
        let parse = |text: &str| Url::parse(text).unwrap();
        for text in [
            "tauri://localhost",
            "tauri://localhost/index.html",
            "http://tauri.localhost/",
            "https://tauri.localhost/section",
        ] {
            assert!(is_app_address(&parse(text), None), "{text}");
        }
        for text in [
            "https://example.org/",
            "http://localhost:5173/",
            "tauri://example.org/",
            "https://tauri.localhost.example.org/",
            "https://user@tauri.localhost/",
            "file:///etc/passwd",
            "data:text/html,x",
            "javascript:alert(1)",
            "about:blank",
            "mailto:someone@example.org",
        ] {
            assert!(!is_app_address(&parse(text), None), "{text}");
        }
    }

    #[test]
    fn a_debug_build_also_permits_the_origin_of_the_dev_server() {
        let dev = Url::parse("http://localhost:5173").unwrap();
        let parse = |text: &str| Url::parse(text).unwrap();
        assert!(is_app_address(&parse("http://localhost:5173/"), Some(&dev)));
        assert!(is_app_address(
            &parse("http://localhost:5173/src/main.tsx"),
            Some(&dev)
        ));
        assert!(!is_app_address(
            &parse("http://localhost:5174/"),
            Some(&dev)
        ));
        assert!(!is_app_address(
            &parse("https://localhost:5173/"),
            Some(&dev)
        ));
        assert!(!is_app_address(&parse("https://example.org/"), Some(&dev)));
        // A dev URL with no origin (for example a file URL) permits nothing.
        let file = Url::parse("file:///tmp/index.html").unwrap();
        assert!(!is_app_address(&file, Some(&file)));
    }
}
