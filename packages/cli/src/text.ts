// The text catalog for the CLI.
// The CLI reads the catalog files from the source folder of @panelscribe/core.
// Thus an edit to a catalog file has an effect without a new build of the core.

import { createTranslator, mergeCatalogs, type Catalog, type Translate } from '@panelscribe/core';
import app from '@panelscribe/core/ui-text/en/app.json' with { type: 'json' };
import cli from '@panelscribe/core/ui-text/en/cli.json' with { type: 'json' };
import common from '@panelscribe/core/ui-text/en/common.json' with { type: 'json' };
import editor from '@panelscribe/core/ui-text/en/editor.json' with { type: 'json' };

/** The merged English catalog: common.json, app.json, editor.json and cli.json. */
export const catalog: Catalog = mergeCatalogs({ common, app, editor, cli });

/** Give the text for a catalog key. */
export const t: Translate = createTranslator(catalog);
