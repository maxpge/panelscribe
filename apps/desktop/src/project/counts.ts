// Counts for the navigator: supporting figures, tables and literature items.

import type { ValidationReport } from '@panelscribe/core';
import type { NavCount } from '../views';

/** Count the items of one navigator group. */
export function navCount(report: ValidationReport, count: NavCount): number {
  const { index } = report;
  switch (count) {
    case 'extended':
      return index.figures.filter((item) => item.data?.kind === 'extended').length;
    case 'supplementary':
      return index.figures.filter((item) => item.data?.kind === 'supplementary').length;
    case 'tables':
      return index.tables.length;
    case 'references':
      return index.references === null ? 0 : Object.keys(index.references.items).length;
  }
}
