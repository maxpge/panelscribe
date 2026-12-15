// F6 and Shift+F6 move the focus to the next or the previous region (docs/M3-DESIGN.md Section 12.2).
// The regions have the attribute data-region. Hidden regions are not in the cycle.

/** The regions in the order of the cycle. */
export const REGION_ORDER = [
  'navigator',
  'outline',
  'text',
  'context',
  'inspector',
  'statusbar',
] as const;

export type RegionName = (typeof REGION_ORDER)[number];

const FOCUSABLE =
  '[contenteditable="true"], button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isShown(element: HTMLElement): boolean {
  if (element.closest('[hidden]') !== null) return false;
  if (element.closest('[inert]') !== null) return false;
  const view = element.ownerDocument.defaultView;
  return view === null || view.getComputedStyle(element).display !== 'none';
}

export interface RegionOptions {
  /** Regions that are not in the cycle now, for example in focus mode. */
  skip?: (name: RegionName) => boolean;
  /** Move the focus into the text. Give false if the text cannot get the focus. */
  focusText?: () => boolean;
}

/** The regions on the screen, in the order of the cycle. */
export function visibleRegions(
  root: Document | Element,
  options: RegionOptions = {},
): { name: RegionName; element: HTMLElement }[] {
  const regions: { name: RegionName; element: HTMLElement }[] = [];
  for (const name of REGION_ORDER) {
    if (options.skip?.(name) === true) continue;
    const element = root.querySelector<HTMLElement>(`[data-region="${name}"]`);
    if (element !== null && isShown(element)) regions.push({ name, element });
  }
  return regions;
}

function focusRegion(
  region: { name: RegionName; element: HTMLElement },
  options: RegionOptions,
): void {
  if (region.name === 'text' && options.focusText?.() === true) return;
  const target = [...region.element.querySelectorAll<HTMLElement>(FOCUSABLE)].find(isShown);
  if (target !== undefined) {
    target.focus();
    return;
  }
  if (!region.element.hasAttribute('tabindex')) region.element.tabIndex = -1;
  region.element.focus();
}

/**
 * Move the focus to the next region (direction 1) or to the previous region (direction -1). Give the name
 * of the region that gets the focus, or null if no region is on the screen.
 */
export function moveToRegion(
  root: Document | Element,
  direction: 1 | -1,
  options: RegionOptions = {},
): RegionName | null {
  const regions = visibleRegions(root, options);
  if (regions.length === 0) return null;
  const doc = root instanceof Document ? root : root.ownerDocument;
  const active = doc.activeElement;
  const current =
    active instanceof HTMLElement
      ? regions.findIndex((region) => region.element.contains(active))
      : -1;
  let index: number;
  if (current < 0) index = direction === 1 ? 0 : regions.length - 1;
  else index = (current + direction + regions.length) % regions.length;
  const region = regions[index];
  if (region === undefined) return null;
  focusRegion(region, options);
  return region.name;
}
