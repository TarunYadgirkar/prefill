export interface VisibleArea {
  left: number;
  top: number;
  right: number;
  bottom: number;
  // Add to a getBoundingClientRect coordinate to get the position: fixed coordinate that draws there.
  fixedX: number;
  fixedY: number;
}

// The on-screen part of the page, in getBoundingClientRect coordinates.
// Per spec rects and position: fixed share the layout viewport, and the visible part starts at
// visualViewport.offsetTop. iOS 26 Safari with the keyboard up instead reports rects from the top of
// the visible part (pageTop equals scrollY) yet still draws fixed boxes from a layout viewport that
// starts offsetTop higher. pageTop - scrollY tells the two apart.
export function visibleArea(): VisibleArea {
  const vv = window.visualViewport;
  if (!vv || vv.width <= 0 || vv.height <= 0) {
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight, fixedX: 0, fixedY: 0 };
  }
  const left = typeof vv.pageLeft === "number" ? vv.pageLeft - window.scrollX : vv.offsetLeft;
  const top = typeof vv.pageTop === "number" ? vv.pageTop - window.scrollY : vv.offsetTop;
  return {
    left,
    top,
    right: left + vv.width,
    bottom: top + vv.height,
    fixedX: vv.offsetLeft - left,
    fixedY: vv.offsetTop - top,
  };
}
