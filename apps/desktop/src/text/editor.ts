// The text of the editor (en/editor.json). Only the editor chunks import this module: the sessions
// module (apps/desktop/src/editor/sessions) and the editor component (apps/desktop/src/editor/SectionEditor).
// Thus the main chunk does not contain this text (docs/M3-DESIGN.md Section 14.1, P10).

import editor from '@panelscribe/core/ui-text/en/editor.json';
import { addEditorCatalog } from './index';

addEditorCatalog(editor);
