// The place of a popup in the editor container (docs/M3-DESIGN.md Section 5.8, "Position"). The hook
// sets the place through the CSSOM after the render. The source code has no inline style attribute
// (rule of apps/desktop/test/security.test.ts).
//
// The popup is under the cursor. If the visible space under the cursor is too small and the space over
// the cursor is larger, the popup goes over the cursor. The popup stays in the width of the container
// and in the visible area, thus the work area does not scroll to the side.

import { useLayoutEffect, type RefObject } from 'react';

export interface PopupPosition {
  /** The left side of the cursor, from the left side of the container. */
  left: number;
  /** The place of the top of the popup under the cursor, from the top of the container. */
  top: number;
  /** The top of the cursor, from the top of the container. With it, the popup can go over the cursor. */
  caretTop?: number | undefined;
}

/** The gap between the cursor and the popup, in pixels. */
const GAP = 4;

interface Area {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** The visible area of an element: the window, cut by each ancestor that scrolls. */
export function visibleArea(element: HTMLElement): Area {
  const area: Area = {
    top: 0,
    left: 0,
    bottom: window.innerHeight || document.documentElement.clientHeight,
    right: window.innerWidth || document.documentElement.clientWidth,
  };
  for (let node = element.parentElement; node !== null; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (!/(auto|scroll|hidden)/.test(`${style.overflowX} ${style.overflowY}`)) continue;
    const rect = node.getBoundingClientRect();
    area.top = Math.max(area.top, rect.top);
    area.left = Math.max(area.left, rect.left);
    area.bottom = Math.min(area.bottom, rect.bottom);
    area.right = Math.min(area.right, rect.right);
  }
  return area;
}

/**
 * The place of a popup in its container, from the box of the container, the size of the popup and the
 * visible area (all in the coordinates of the window). The result is in the coordinates of the container.
 */
export function placePopup(
  position: PopupPosition,
  container: { top: number; left: number; width: number },
  popup: { width: number; height: number },
  area: Area,
): { left: number; top: number } {
  let top = position.top;
  if (position.caretTop !== undefined) {
    const below = area.bottom - (container.top + position.top);
    const above = container.top + position.caretTop - GAP - area.top;
    if (popup.height > below && above > below) {
      top = position.caretTop - GAP - Math.min(popup.height, above);
    }
  }
  const minLeft = Math.max(0, area.left - container.left);
  const maxLeft = Math.min(container.width, area.right - container.left) - popup.width;
  const left = Math.max(minLeft, Math.min(position.left, maxLeft));
  return { left, top };
}

/** Put the root element of a popup at the position. The hook runs after each render of the popup. */
export function usePopupPosition(
  ref: RefObject<HTMLElement | null>,
  position: PopupPosition,
): void {
  const { left, top, caretTop } = position;
  useLayoutEffect(() => {
    const element = ref.current;
    if (element === null) return;
    element.style.bottom = '';
    element.style.left = `${left}px`;
    element.style.top = `${top}px`;
    const container = element.offsetParent;
    if (!(container instanceof HTMLElement)) return;
    const box = container.getBoundingClientRect();
    const rect = element.getBoundingClientRect();
    const place = placePopup(
      { left, top, caretTop },
      { top: box.top, left: box.left, width: container.clientWidth },
      { width: rect.width, height: rect.height },
      visibleArea(container),
    );
    element.style.left = `${place.left}px`;
    element.style.top = `${place.top}px`;
  });
}
