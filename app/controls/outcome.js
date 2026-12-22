// Compare vertical motion near the wheel, not the whole desktop. A clock,
// caret, hover or redraw can change a frame without scrolling the pane.
// Pixels stay local and are only sampled while checking this one action.
//
// The picture is cut into narrow columns. Each short piece of a row that
// changed is looked up in the other picture, and votes for how far it moved. A
// blank piece fits nearly everywhere, so it says nothing, and one that fits in
// a few places has a smaller vote. The size of a change decides what fits, so
// pale text counts as much as black.
const common = 40; // A piece that fits in more places than this is ignored.
const enough = 100; // This many pieces are plenty to decide.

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
  const cx = Math.round((x * (width - 1)) / 1000),
    cy = Math.round((y * (height - 1)) / 1000);
  const wide = Math.max(8, Math.floor(width / 34));
  const gap = Math.max(1, Math.floor(wide / 16));
  const points = Math.floor(wide / gap);
  // Neighboring points use another color, so a red and a green picture differ.
  // Rows are blurred a little, because text in a picture that was made smaller
  // can move by half a pixel.
  const column = ({ bytes }, left) => {
    const rows = new Uint8Array(height * points);
    for (let p = 0; p < points; p++) {
      const offset = (left + p * gap) * 4 + (p % 3);
      for (let row = 0; row < height; row++) {
        const at = (r) =>
          bytes[Math.min(height - 1, Math.max(0, r)) * width * 4 + offset];
        rows[row * points + p] = (at(row - 1) + 2 * at(row) + at(row + 1)) >> 2;
      }
    }
    return rows;
  };
  const difference = (from, row, to, other, limit) => {
    let sum = 0;
    for (let p = 0; p < points && sum <= limit; p++)
      sum += Math.abs(from[row * points + p] - to[other * points + p]);
    return sum;
  };
  const farthest = Math.floor(height * 0.88);
  const votes = new Float64Array(2 * farthest + 1);
  const columns = new Uint32Array(2 * farthest + 1);
  // How much each row could vote, for what's near the pointer now and for what
  // was there before a long scroll took it away.
  const now = new Float64Array(height),
    then = new Float64Array(height);
  const radius = Math.ceil(height * 0.38);
  const pace = Math.max(1, Math.round(height / 270));
  let total = 0;
  // Collect the votes of one column. Returns whether it stayed where it was.
  function look(left, bit) {
    const before = column(a, left),
      after = column(b, left);
    let stayed = 0,
      went = 0;
    for (const [from, to, sign, weights] of [
      [after, before, 1, now],
      [before, after, -1, then],
    ])
      for (
        let row = Math.max(0, cy - radius), i = 0;
        row < Math.min(height, cy + radius);
        row += pace, i++
      ) {
        const change = difference(from, row, to, row, Infinity);
        const moved = change >= points * 2.2;
        // A few rows are enough to tell that something stayed.
        if (!moved && i % 4) continue;
        const limit = Math.max(points * 1.3, moved ? change * 0.4 : 0);
        const fits = [];
        for (
          let other = Math.max(0, row - farthest);
          other <= Math.min(height - 1, row + farthest) &&
          fits.length <= common;
          other++
        )
          if (
            Math.abs(other - row) >= (moved ? 2 : 4) &&
            difference(from, row, to, other, limit) <= limit
          )
            fits.push((other - row) * sign);
        if (fits.length > common) continue;
        const weight = 1 / Math.max(1, fits.length);
        if (!moved) {
          stayed += 4 * weight;
          continue;
        }
        went += weight;
        total += weight;
        weights[row] += weight;
        for (const shift of fits) {
          votes[shift + farthest] += weight;
          columns[shift + farthest] |= bit;
        }
      }
    return stayed > went;
  }
  // Start at the pointer and look outward, also across blank space. Whatever
  // stayed belongs to another pane, or to one that didn't scroll. Stop there.
  const start = Math.min(width - wide, Math.max(0, cx - (wide >> 1)));
  if (look(start, 1)) return false;
  const open = [true, true];
  for (let i = 1; open.includes(true) && (i <= 2 || total < enough); i++)
    for (const side of [0, 1]) {
      const left = start + (side ? i : -i) * wide;
      open[side] &&=
        left >= 0 &&
        left + wide <= width &&
        !look(left, 1 << (1 + ((2 * i + side) % 30)));
    }
  const sum = (weights, first, last) => {
    let result = 0;
    for (let row = Math.max(0, first); row < Math.min(height, last); row++)
      result += weights[row];
    return result;
  };
  // Text and images must reappear together in several rows and columns. Two
  // neighbors share the votes when something moved by half a pixel.
  function best(direction) {
    let score = 0,
      distance = 0;
    for (let shift = 2; shift <= farthest; shift++) {
      const i = farthest + shift * direction;
      const near = votes[i] + (votes[i + direction] || 0);
      const seen = columns[i] | columns[i + direction];
      if (seen & (seen - 1) && near > score) {
        score = near;
        distance = shift * direction;
      }
    }
    // Leave out what the scroll moved past the edge.
    const possible =
      sum(now, -distance, height - distance) +
      sum(then, distance, height + distance);
    return { score, share: score / possible };
  }
  // Reject ambiguous periodic patterns and motion in the opposite direction.
  // A long scroll leaves less to compare, so the share that fits counts too.
  const forward = best(Math.sign(dy)),
    back = best(-Math.sign(dy));
  return (
    forward.score >= 5 &&
    forward.share >= 0.6 &&
    forward.score * forward.share > back.score * back.share * 3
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
