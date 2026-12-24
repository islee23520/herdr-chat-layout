// Scroll handles are in script units. Element sizes and window coordinates
// already include the user's zoom. Return only the part inside the feed.
export function videoPosition({ width, height, top, viewport, offset, zoom, prefix, left, slotWidth, slotHeight }) {
  if (![width,height,top,viewport,offset,zoom,prefix,left,slotWidth,slotHeight].every(Number.isFinite)
      || Math.min(width,height,viewport,zoom,slotWidth,slotHeight) <= 0) return 'hide';
  const y = top + prefix + (14 + 12 - offset) * zoom;
  const bottom = top + viewport * zoom;
  if (y >= bottom || y + slotHeight <= top) return 'hide';
  return [left/width, y/height, slotWidth/width, slotHeight/height, top/height, bottom/height].join(',');
}
