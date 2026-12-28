function paneRects(count, area, gap = 10) {
  if (!Number.isSafeInteger(count) || count < 1) return [];
  const columns = Math.ceil(Math.sqrt(count));
  const rows = Math.ceil(count / columns);
  const availableHeight = Math.max(rows, area.height - gap * (rows + 1));
  const out = [];
  for (let row = 0; row < rows; row++) {
    const rowCount = Math.min(columns, count - row * columns);
    const availableWidth = Math.max(rowCount, area.width - gap * (rowCount + 1));
    const top = Math.floor(row * availableHeight / rows);
    const bottom = Math.floor((row + 1) * availableHeight / rows);
    for (let col = 0; col < rowCount; col++) {
      const left = Math.floor(col * availableWidth / rowCount);
      const right = Math.floor((col + 1) * availableWidth / rowCount);
      out.push({ x: area.x + gap * (col + 1) + left, y: area.y + gap * (row + 1) + top,
        width: right - left, height: bottom - top });
    }
  }
  return out;
}
module.exports = { paneRects };
