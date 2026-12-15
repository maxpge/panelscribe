//! The spell check of the editor (`docs/M3-DESIGN.md`, Section 10).
//!
//! The module includes the Hunspell dictionaries of `crates/backend/dictionaries/` in the binary. It
//! makes each dictionary at the first use (about 10 ms) and keeps it for the life of the process. The
//! backend does not know the project dictionary or the built-in word list. The front end applies them.

use std::sync::OnceLock;

use serde::{Deserialize, Serialize};
use spellbook::Dictionary;
use unicode_normalization::UnicodeNormalization;
use unicode_normalization::char::is_combining_mark;

use crate::errors::AdapterError;

/// The maximum number of words in one `check_spelling` call.
pub const MAX_WORDS: usize = 10_000;

/// The maximum length of one word in characters (Unicode scalar values).
pub const MAX_WORD_CHARS: usize = 64;

/// The maximum number of suggestions for one word.
pub const MAX_SUGGESTIONS: usize = 6;

const EN_US_AFF: &str = include_str!("../dictionaries/en_US.aff");
const EN_US_DIC: &str = include_str!("../dictionaries/en_US.dic");
const EN_GB_AFF: &str = include_str!("../dictionaries/en_GB.aff");
const EN_GB_DIC: &str = include_str!("../dictionaries/en_GB.dic");

static EN_US: OnceLock<Option<Dictionary>> = OnceLock::new();
static EN_GB: OnceLock<Option<Dictionary>> = OnceLock::new();

/// A spelling language.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub enum Language {
    /// English (US): the dictionary `en_US`.
    #[serde(rename = "en-US")]
    EnUs,
    /// English (UK): the dictionary `en_GB-ise`.
    #[serde(rename = "en-GB")]
    EnGb,
}

impl Language {
    /// All languages.
    pub const ALL: [Language; 2] = [Language::EnUs, Language::EnGb];

    /// The text of the language, for example `en-GB`.
    pub fn as_str(self) -> &'static str {
        match self {
            Language::EnUs => "en-US",
            Language::EnGb => "en-GB",
        }
    }

    /// Read the text of a language. Another text gives `input.invalid` with the field `language`.
    pub fn parse(text: &str) -> Result<Self, AdapterError> {
        Language::ALL
            .into_iter()
            .find(|language| language.as_str() == text)
            .ok_or_else(|| AdapterError::input_invalid("language"))
    }

    /// The dictionary of the language. The first call makes it.
    fn dictionary(self) -> Result<&'static Dictionary, AdapterError> {
        let (cell, aff, dic) = match self {
            Language::EnUs => (&EN_US, EN_US_AFF, EN_US_DIC),
            Language::EnGb => (&EN_GB, EN_GB_AFF, EN_GB_DIC),
        };
        // The files are fixed, and a unit test reads each of them. Thus the parse does not fail. If it
        // fails, the result is an error, not a stop of the application.
        cell.get_or_init(|| Dictionary::new(aff, dic).ok())
            .as_ref()
            .ok_or_else(|| AdapterError::io_failed(""))
    }
}

/// The form of a word for the dictionary: U+2019 becomes an apostrophe (rule SP8).
fn dictionary_form(word: &str) -> String {
    word.replace('\u{2019}', "'")
}

/// The word with no accents (NFD, then no combining marks). `None` if the word has no accents.
fn without_accents(word: &str) -> Option<String> {
    let plain: String = word.nfd().filter(|c| !is_combining_mark(*c)).collect();
    let changed = plain.nfc().collect::<String>() != word.nfc().collect::<String>();
    changed.then_some(plain)
}

fn check_word_length(word: &str, field: &str) -> Result<(), AdapterError> {
    if word.chars().count() > MAX_WORD_CHARS {
        return Err(AdapterError::input_invalid(field));
    }
    Ok(())
}

/// True if the dictionary knows the word. An unknown word with accents is correct if the dictionary
/// knows its form without accents (rule SP9). The dictionaries have no accents.
fn is_known(dictionary: &Dictionary, word: &str) -> bool {
    let word = dictionary_form(word);
    if dictionary.check(&word) {
        return true;
    }
    without_accents(&word).is_some_and(|plain| dictionary.check(&plain))
}

/// Check the words. The result has the indexes of the unknown words, in increasing order.
///
/// Errors: `input.invalid` with the field `words` for more than [`MAX_WORDS`] words or for a word
/// longer than [`MAX_WORD_CHARS`] characters.
pub fn check(language: Language, words: &[String]) -> Result<Vec<u32>, AdapterError> {
    if words.len() > MAX_WORDS {
        return Err(AdapterError::input_invalid("words"));
    }
    for word in words {
        check_word_length(word, "words")?;
    }
    let dictionary = language.dictionary()?;
    Ok(words
        .iter()
        .enumerate()
        .filter(|(_, word)| !is_known(dictionary, word))
        .filter_map(|(index, _)| u32::try_from(index).ok())
        .collect())
}

/// The suggestions for a word: [`MAX_SUGGESTIONS`] or fewer, in the order of the dictionary.
///
/// The work takes 5 to 35 ms. Call it on a blocking thread. Errors: `input.invalid` with the field
/// `word` for a word longer than [`MAX_WORD_CHARS`] characters.
pub fn suggest(language: Language, word: &str) -> Result<Vec<String>, AdapterError> {
    check_word_length(word, "word")?;
    let dictionary = language.dictionary()?;
    let mut suggestions = Vec::new();
    let word = dictionary_form(word);
    if word.trim().is_empty() {
        return Ok(suggestions);
    }
    dictionary.suggest(&word, &mut suggestions);
    suggestions.truncate(MAX_SUGGESTIONS);
    Ok(suggestions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::errors::ErrorCode;
    use std::path::Path;
    use std::time::Instant;

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|word| (*word).to_owned()).collect()
    }

    fn unknown(language: Language, list: &[&str]) -> Vec<String> {
        let list = words(list);
        check(language, &list)
            .unwrap()
            .into_iter()
            .map(|index| list[index as usize].clone())
            .collect()
    }

    #[test]
    fn each_dictionary_loads() {
        for language in Language::ALL {
            assert!(language.dictionary().is_ok(), "{}", language.as_str());
        }
    }

    #[test]
    fn the_languages_have_their_text_form() {
        for language in Language::ALL {
            assert_eq!(Language::parse(language.as_str()), Ok(language));
            assert_eq!(
                serde_json::to_value(language).unwrap(),
                serde_json::json!(language.as_str())
            );
        }
        let error = Language::parse("en").unwrap_err();
        assert_eq!(error.code, ErrorCode::InputInvalid);
        assert_eq!(error.message_key, "error.input_invalid");
        assert_eq!(error.params.get("field"), Some(&"language".into()));
        assert!(Language::parse("de-DE").is_err());
    }

    #[test]
    fn known_and_unknown_words_agree_with_the_language() {
        let list = [
            "the", "tumour", "tumor", "colour", "color", "analyse", "analyze", "teh", "recieve",
        ];
        assert_eq!(
            unknown(Language::EnUs, &list),
            ["tumour", "colour", "analyse", "teh", "recieve"]
        );
        assert_eq!(
            unknown(Language::EnGb, &list),
            ["tumor", "color", "analyze", "teh", "recieve"]
        );
    }

    #[test]
    fn the_result_has_the_indexes_of_the_unknown_words() {
        let list = words(&["mitochondira", "cell", "phosphorilation", "protein", "teh"]);
        assert_eq!(check(Language::EnUs, &list).unwrap(), [0, 2, 4]);
        assert_eq!(check(Language::EnGb, &[]).unwrap(), Vec::<u32>::new());
    }

    #[test]
    fn the_right_single_quotation_mark_is_an_apostrophe() {
        for language in Language::ALL {
            assert_eq!(
                unknown(language, &["don\u{2019}t", "don't", "patient\u{2019}s"]),
                Vec::<String>::new()
            );
        }
    }

    #[test]
    fn a_word_with_accents_is_known_if_its_plain_form_is_known() {
        for language in Language::ALL {
            assert_eq!(
                unknown(language, &["naïve", "café", "re\u{301}sume\u{301}", "tëh"]),
                ["tëh"]
            );
        }
        assert_eq!(without_accents("cell"), None);
        assert_eq!(without_accents("naïve").as_deref(), Some("naive"));
    }

    #[test]
    fn the_limits_give_input_invalid() {
        let many = vec!["cell".to_owned(); MAX_WORDS + 1];
        let error = check(Language::EnUs, &many).unwrap_err();
        assert_eq!(error, AdapterError::input_invalid("words"));
        let enough = vec!["cell".to_owned(); MAX_WORDS];
        assert_eq!(check(Language::EnUs, &enough).unwrap(), Vec::<u32>::new());

        let long = "a".repeat(MAX_WORD_CHARS + 1);
        let error = check(Language::EnGb, std::slice::from_ref(&long)).unwrap_err();
        assert_eq!(error, AdapterError::input_invalid("words"));
        let error = suggest(Language::EnGb, &long).unwrap_err();
        assert_eq!(error, AdapterError::input_invalid("word"));
        // The limit counts characters, not bytes.
        let accents = "é".repeat(MAX_WORD_CHARS);
        assert!(check(Language::EnUs, std::slice::from_ref(&accents)).is_ok());
        assert!(suggest(Language::EnUs, &accents).is_ok());
    }

    #[test]
    fn the_suggestions_contain_the_correct_word() {
        let cases = [
            ("teh", "the"),
            ("recieve", "receive"),
            ("occured", "occurred"),
            ("neccessary", "necessary"),
            ("phosphorilation", "phosphorylation"),
            ("mitochondira", "mitochondria"),
        ];
        for language in Language::ALL {
            for (word, expected) in cases {
                let suggestions = suggest(language, word).unwrap();
                assert!(suggestions.len() <= MAX_SUGGESTIONS);
                assert!(
                    suggestions.iter().any(|suggestion| suggestion == expected),
                    "{word} ({}): {suggestions:?}",
                    language.as_str()
                );
            }
        }
        assert_eq!(suggest(Language::EnUs, "").unwrap(), Vec::<String>::new());
        assert_eq!(suggest(Language::EnUs, "  ").unwrap(), Vec::<String>::new());
    }

    #[test]
    fn twenty_thousand_known_words_take_less_than_50_ms() {
        // The words of a Methods text. Each word is known in both languages.
        let text = "the cells were washed with buffer and then incubated for two hours at room \
                    temperature before the samples were analysed with a microscope and the results \
                    were recorded in a table for each experiment of the study";
        let source: Vec<String> = text
            .split_whitespace()
            .map(|word| word.replace("analysed", "examined"))
            .collect();
        let list: Vec<String> = source.iter().cycle().take(10_000).cloned().collect();
        for language in Language::ALL {
            // Make the dictionary before the time starts (load time is not part of the budget).
            assert_eq!(check(language, &list[..1]).unwrap(), Vec::<u32>::new());
            let start = Instant::now();
            for _ in 0..2 {
                assert_eq!(check(language, &list).unwrap(), Vec::<u32>::new());
            }
            let elapsed = start.elapsed();
            assert!(
                elapsed.as_millis() < 50,
                "{}: 20,000 words took {elapsed:?}",
                language.as_str()
            );
        }
    }

    /// The words of the texts of `fixtures/spelling/` (`docs/M3-DESIGN.md`, Section 10.3). For each
    /// text `<name>.txt`, the unit test of part A writes the words for the backend into
    /// `<name>.words.txt`. Each text has 3 misspelled words on purpose. Thus a maximum of 3 words can
    /// be unknown in each language.
    #[test]
    fn the_words_of_the_spelling_fixtures_are_known_except_the_misspelled_words() {
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/spelling");
        let Ok(items) = std::fs::read_dir(&folder) else {
            // Part C adds the folder. Without the folder, the test has no input.
            return;
        };
        let mut texts: Vec<_> = items
            .filter_map(Result::ok)
            .map(|item| item.path())
            .filter(|path| {
                path.extension().is_some_and(|extension| extension == "txt")
                    && !path.to_string_lossy().ends_with(".words.txt")
            })
            .collect();
        texts.sort();
        for text in texts {
            let words_path = text.with_extension("words.txt");
            let content = std::fs::read_to_string(&words_path)
                .unwrap_or_else(|_| panic!("{} has no file .words.txt", text.display()));
            let list: Vec<String> = content
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_owned)
                .collect();
            assert!(!list.is_empty(), "{} is empty", words_path.display());
            for language in Language::ALL {
                let found: Vec<&String> = check(language, &list)
                    .unwrap()
                    .into_iter()
                    .map(|index| &list[index as usize])
                    .collect();
                assert!(
                    found.len() <= 3,
                    "{} ({}): unknown words {found:?}",
                    words_path.display(),
                    language.as_str()
                );
            }
        }
    }
}
