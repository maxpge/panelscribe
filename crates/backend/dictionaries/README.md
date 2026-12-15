# Dictionaries of the spell check

The module `crates/backend/src/spelling.rs` includes these files with `include_str!` (docs/M3-DESIGN.md, Section 10.2).
The files are copies with no change. The Ispell licence asks for a mark on modified versions. A change needs a decision of the lead.

| File | Source | Version | SHA-256 |
|---|---|---|---|
| `en_US.aff` | `index.aff` of the npm package `dictionary-en` | 4.0.0 | `8ae1f19d4840d957728ad90555d5a8dff6cc5c046279c95ff0c00fc0a0136c7b` |
| `en_US.dic` | `index.dic` of the npm package `dictionary-en` | 4.0.0 | `f0b1a234bd178bdd01875b2a392a9647f888b8fe879f79c52aae62c2759b3647` |
| `LICENSE-SCOWL.txt` | `license` of the npm package `dictionary-en` | 4.0.0 | `2a7e8d8ae9e8facc84818546ae2a8d83aec5e9c80a675ff789acd1c338b53b3d` |
| `en_GB.aff` | `index.aff` of the npm package `dictionary-en-gb` | 3.0.0 | `8ae1f19d4840d957728ad90555d5a8dff6cc5c046279c95ff0c00fc0a0136c7b` |
| `en_GB.dic` | `index.dic` of the npm package `dictionary-en-gb` | 3.0.0 | `869fe17ba4ee4b5401c60a666ee2d6a3dcc237f460b7294435df1cc6a799aa57` |
| `LICENSE-SCOWL-en_GB.txt` | `license` of the npm package `dictionary-en-gb` | 3.0.0 | `81b644347b40804c25811267efbea024a30b2bb1642fefa9c9c50f7b0bbcb67f` |

- The npm packages come from the npm registry. The packages are the SCOWL dictionaries en_US and en_GB-ise of 2020-12-07 (SCOWL size 60), from http://wordlist.sourceforge.net.
- The two licence files are the same text except for the name of the dictionary, the build date and the word list command. Thus both are here.
- The licence of the packages is "(MIT AND BSD)". The licence files give the copyright notices of SCOWL, Ispell, the UK English word list (UKACD) and WordNet. The notices must stay with each copy.
- The licence check of `scripts/check-licences.mjs` does not see these files, because they are not an npm package and not a crate. `THIRD_PARTY_NOTICES.md` has them in the section "Data files". This is not legal advice.
- `.gitattributes` keeps the bytes of the files with no line end conversion. Thus the SHA-256 values stay correct.
