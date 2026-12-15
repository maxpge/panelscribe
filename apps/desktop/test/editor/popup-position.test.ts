import { describe, expect, it } from 'vitest';
import { placePopup } from '../../src/editor/popup-position';

// Section 5.8 of docs/M3-DESIGN.md: the popup stays in the visible area and in the width of the
// container. The values are in pixels. The container starts at (100, 50) in the window.
const container = { top: 50, left: 100, width: 600 };
const area = { top: 50, left: 100, bottom: 800, right: 700 };
const popup = { width: 300, height: 320 };

describe('placePopup', () => {
  it('puts the popup under the cursor when the space under the cursor is sufficient', () => {
    expect(placePopup({ left: 40, top: 124, caretTop: 100 }, container, popup, area)).toEqual({
      left: 40,
      top: 124,
    });
  });

  it('puts the popup over the cursor when the space under the cursor is too small', () => {
    // The cursor is near the bottom of the visible area: 726 + 50 = 776, 24 pixels to the bottom.
    const place = placePopup({ left: 40, top: 726, caretTop: 702 }, container, popup, area);
    expect(place.top).toBe(702 - 4 - 320);
    expect(place.top + popup.height).toBeLessThanOrEqual(702);
  });

  it('keeps the popup under the cursor when the space over the cursor is smaller', () => {
    const small = { top: 50, left: 100, bottom: 200, right: 700 };
    expect(placePopup({ left: 40, top: 60, caretTop: 36 }, container, popup, small).top).toBe(60);
  });

  it('keeps the popup under the cursor when the position has no top of the cursor', () => {
    expect(placePopup({ left: 40, top: 726 }, container, popup, area).top).toBe(726);
  });

  it('moves the popup to the left when the cursor is near the right side of the container', () => {
    const place = placePopup({ left: 560, top: 124, caretTop: 100 }, container, popup, area);
    expect(place.left).toBe(600 - 300);
  });

  it('keeps the popup in the visible area when the container is wider than the window', () => {
    const wide = { top: 50, left: 100, width: 1200 };
    const place = placePopup({ left: 900, top: 124, caretTop: 100 }, wide, popup, area);
    expect(place.left + 100 + popup.width).toBeLessThanOrEqual(area.right);
  });

  it('does not put the popup before the left side of the container', () => {
    const narrow = { top: 50, left: 100, width: 200 };
    expect(placePopup({ left: 40, top: 124 }, narrow, popup, area).left).toBe(0);
  });
});
