// Compare vertical motion near the wheel, not the whole desktop. A clock,
// caret, hover or redraw can change a frame without scrolling the pane.
// Pixels stay local and are only sampled while checking this one action.
function scrollMoved(a, b, { x, y, dy }) {
  if (!a || !b || !(x >= 0 && y >= 0 && x <= 1000 && y <= 1000) || !dy)
    return false;
  const { width, height } = a;
  if (
    width !== b.width ||
    height !== b.height ||
    width < 32 ||
    height < 32 ||
    a.bytes.length !== width * height * 4 ||
    b.bytes.length !== a.bytes.length
  )
    return false;
  // Sample nine vertical lines around the pointer. Compare only where the
  // original pixel visibly changed. Matching blank space proves nothing.
  const cx = Math.round((x * (width - 1)) / 1000),
    cy = Math.round((y * (height - 1)) / 1000);
  const gap = Math.max(2, Math.floor(width / 55));
  const stride = width * 4;
  const samples = [];
  const distance = (i, j) =>
    Math.abs(a.bytes[i] - b.bytes[j]) +
    Math.abs(a.bytes[i + 1] - b.bytes[j + 1]) +
    Math.abs(a.bytes[i + 2] - b.bytes[j + 2]);
  const radius = Math.ceil(height * 0.38);
  for (
    let row = Math.max(0, cy - radius);
    row < Math.min(height, cy + radius);
    row += Math.max(1, Math.ceil(height / 100))
  ) {
    for (let line = -4; line <= 4; line++) {
      const column = cx + line * gap;
      if (column < 0 || column >= width) continue;
      const i = row * stride + column * 4;
      if (distance(i, i) > 105) samples.push({ i, row, line });
    }
  }
  if (samples.length < 12) return false;
  // Text and images must reappear together over several rows and columns.
  // Reject ambiguous periodic patterns and motion in the opposite direction.
  function best(direction) {
    let score = 0;
    for (let shift = 2; shift < height * 0.88; shift++) {
      const delta = shift * direction;
      let total = 0,
        hits = 0,
        lines = 0,
        first = height,
        last = 0;
      for (const { i, row, line } of samples) {
        const from = row + delta;
        if (from < 0 || from >= height) continue;
        total++;
        if (distance(i + delta * stride, i) < 56) {
          hits++;
          lines |= 1 << (line + 4);
          first = Math.min(row, first);
          last = Math.max(row, last);
        }
      }
      if (
        hits >= 12 &&
        lines & (lines - 1) &&
        last - first >= height * 0.08 &&
        hits >= total * 0.65
      )
        score = Math.max(score, hits);
    }
    return score;
  }
  const forward = best(Math.sign(dy));
  return (
    forward >= samples.length * 0.25 && forward > best(-Math.sign(dy)) * 1.12
  );
}
function scrollCheck(nativeImage) {
  function decode(frame) {
    const image = nativeImage.createFromDataURL(frame);
    if (image.isEmpty()) return null;
    return { ...image.getSize(), bytes: image.toBitmap() };
  }
  return (before, after, at) => scrollMoved(decode(before), decode(after), at);
}
module.exports = { scrollCheck, scrollMoved };
