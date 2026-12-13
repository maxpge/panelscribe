# ui-text catalog

All text that the application shows is in this folder. Components use keys. They do not contain literal text.

- `en/common.json`: application name, shared messages and errors.
- `en/app.json`: desktop user interface.
- `en/cli.json`: command-line output and help.

Rules:

1. Each value uses ASD-STE100. See `docs/text-standard.md`.
2. Keys use dotted lowercase names, for example `nav.overview`.
3. Placeholders use braces, for example `{path}`.
4. A key exists in one file only.
5. The text check (`panelscribe check-text`) tests each value. CI runs it.
