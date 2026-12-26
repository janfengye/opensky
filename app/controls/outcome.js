// Compare vertical motion near the wheel, not the whole desktop. A clock,
// caret, hover or redraw can change a frame without scrolling the pane.
// Pixels stay local and are only sampled while checking this one action.
//
// The picture is cut into narrow columns. Each short piece of a row that
// changed is looked up in the other picture, and votes for how far it moved. A
// blank piece fits nearly everywhere, so it says nothing, and one that fits in
// a few places has a smaller vote. The size of a change decides what fits, so
// pale text counts as much as black.
//
// A list can be much smaller than the screen. Looking up and down from the
// pointer, it ends where something clearly stayed.
const common = 40; // A piece that fits in more places than this is ignored.
const enough = 100; // This many pieces can be plenty to decide.
const still = 2; // This many pieces that stayed are where a pane ends.
const patience = 250; // Milliseconds. Nothing else runs meanwhile, not even Stop.
// The mouse pointer can be in the picture. It stays where it is, on top of what
// moves. An arrow points at the spot from below, and a text cursor is around it.
// `mouse` is where the person's own rests, if that isn't where Opensky scrolled.
const cursor = { left: 12, right: 24, above: 16, below: 28 };

// Returns true if it scrolled and false if it didn't. If much changed there and
// nobody can tell how far it went, such as after a whole page, returns null.
function compare(a, b, { x, y, dy, mouse }) {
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
  const pixel = (at) => [
    Math.round((at.x * (width - 1)) / 1000),
    Math.round((at.y * (height - 1)) / 1000),
  ];
  const [cx, cy] = pixel({ x, y });
  const arrows = [[cx, cy], ...(mouse ? [pixel(mouse)] : [])];
  const wide = Math.max(8, Math.floor(width / 34));
  const gap = Math.max(1, Math.floor(wide / 16));
  const points = Math.floor(wide / gap);
  // Neighboring points use another color, so a red and a green picture differ.
  // Rows are blurred a little, because text in a picture that was made smaller
  // can move by half a pixel.
  const column = ({ bytes }, left) => {
    const rows = new Uint8Array(height * points);
    rows.sums = new Int32Array(height * 4);
    for (let p = 0; p < points; p++) {
      const offset = (left + p * gap) * 4 + (p % 3);
      for (let row = 0; row < height; row++) {
        const at = (r) =>
          bytes[Math.min(height - 1, Math.max(0, r)) * width * 4 + offset];
        const value = (at(row - 1) + 2 * at(row) + at(row + 1)) >> 2;
        rows[row * points + p] = value;
        rows.sums[row * 4 + Math.floor((p * 4) / points)] += value;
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
  // The sums of the four quarters can't differ by more than all their points do.
  // That rules out most rows at once.
  const unlike = ({ sums }, row, { sums: others }, other, limit) => {
    let sum = 0;
    for (let quarter = 0; quarter < 4; quarter++)
      sum += Math.abs(sums[row * 4 + quarter] - others[other * 4 + quarter]);
    return sum > limit;
  };
  // One color all along, such as a line between two rows of a list.
  const flat = (from, row) => {
    for (let p = row * points + 3; p < (row + 1) * points; p++)
      if (Math.abs(from[p] - from[p - 3]) > 6) return false;
    return true;
  };
  const farthest = Math.floor(height * 0.88);
  const votes = new Float64Array(2 * farthest + 1);
  const columns = new Uint32Array(2 * farthest + 1);
  const parts = new Uint32Array(2 * farthest + 1);
  // How much each row could vote, for what's near the pointer now and for what
  // was there before a long scroll took it away.
  const now = new Float64Array(height),
    then = new Float64Array(height);
  const radius = Math.ceil(height * 0.38);
  const pace = Math.max(1, Math.round(height / 270));
  const band = pace * 4;
  // The rows of the pane. What stayed above and below the pointer ends it.
  let top = 0,
    bottom = height;
  // The rows that changed, which end sooner when there's nothing around it.
  let low = height,
    high = 0;
  let total = 0;
  // Where else in the pane a piece of a row fits. Too many places say nothing.
  function places(from, to, row, change) {
    const moved = change >= points * 2.2;
    const limit = Math.max(points * 1.3, moved ? change * 0.4 : 0);
    const fits = [];
    for (
      let other = Math.max(top, row - farthest);
      other < Math.min(bottom, row + farthest + 1) && fits.length <= common;
      other++
    )
      if (
        Math.abs(other - row) >= (moved ? 2 : 4) &&
        !unlike(from, row, to, other, limit) &&
        difference(from, row, to, other, limit) <= limit
      )
        fits.push(other - row);
    return fits.length > common ? null : fits;
  }
  // Lines between rows all look alike. Many of them must not outvote the text.
  const worth = (from, row, fits) =>
    (flat(from, row) ? 0.1 : 1) / Math.max(1, fits.length);
  // Compare one column, up and down from the pointer. Until something moved, each
  // one can show that the pane is less high. Returns whether it stayed.
  function look(left, bit) {
    const before = column(a, left),
      after = column(b, left);
    const changed = [],
      ends = [top, bottom];
    const covers = arrows.filter(
      ([at]) => left <= at + cursor.right && left + wide > at - cursor.left,
    );
    let stayed = 0,
      around = 0,
      went = 0;
    for (const [side, way] of [-1, 1].entries()) {
      let quiet = 0,
        edge = null;
      for (
        let row = side ? cy : cy - pace, i = 0;
        Math.abs(row - cy) <= radius && row >= top && row < bottom;
        row += way * pace, i++
      ) {
        if (
          covers.some(
            ([, at]) => row >= at - cursor.above && row <= at + cursor.below,
          )
        )
          continue;
        const change = difference(after, row, before, row, Infinity);
        if (change >= points * 2.2) {
          stayed += quiet;
          quiet = 0;
          edge = null;
          changed.push([row, change]);
          low = Math.min(low, row);
          high = Math.max(high, row + pace);
          continue;
        }
        // A few rows are enough to tell that something stayed.
        const fits = i % 2 ? null : places(after, before, row, change);
        if (!fits) continue;
        edge ??= row;
        quiet += worth(after, row, fits);
        if (quiet < still) continue;
        ends[side] = side ? edge : edge + 1;
        break;
      }
      around += quiet;
    }
    // Beside the short words of a small list, what's around it shows the most.
    // There the pointer has some room. On something that stayed, it has none.
    if (!total && ends[1] - ends[0] >= height * 0.1) [top, bottom] = ends;
    else stayed += around;
    for (const [row, change] of changed)
      for (const [from, to, sign, weights] of [
        [after, before, 1, now],
        [before, after, -1, then],
      ]) {
        const fits = places(from, to, row, change);
        if (!fits) continue;
        const weight = worth(from, row, fits);
        went += weight;
        total += weight;
        weights[row] += weight;
        for (const shift of fits) {
          votes[shift * sign + farthest] += weight;
          columns[shift * sign + farthest] |= bit;
          // Where it was before. A thin line stays within one or two parts.
          const was = sign > 0 ? row + shift : row;
          parts[shift * sign + farthest] |= 1 << (Math.floor(was / band) % 31);
        }
      }
    return stayed >= 1 && stayed > went;
  }
  const several = (bits, least) => {
    for (; bits && least; least--) bits &= bits - 1;
    return !least;
  };
  const sum = (weights, first, last) => {
    let result = 0;
    for (let row = Math.max(0, first); row < Math.min(height, last); row++)
      result += weights[row];
    return result;
  };
  // Text and images must reappear together in several parts and columns. Two
  // neighbors share the votes when something moved by half a pixel.
  function best(direction) {
    // Close to where the search ended, it could still go on after a blank line.
    const first = low < cy - radius * 0.7 ? top : low,
      last = high > cy + radius * 0.7 ? bottom : high;
    let score = 0,
      distance = 0,
      spread = false;
    const most = Math.min(farthest, Math.floor((last - first) * 0.88));
    for (let shift = 2; shift <= most; shift++) {
      const i = farthest + shift * direction;
      const both = votes[i] + (votes[i + direction] || 0);
      if (
        both > score &&
        several(columns[i] | columns[i + direction], 2) &&
        several(parts[i] | parts[i + direction], 3)
      ) {
        score = both;
        distance = shift * direction;
        spread = several(parts[i] | parts[i + direction], 5);
      }
    }
    // Leave out what the scroll moved past the edge.
    const possible =
      sum(now, first - distance, last - distance) +
      sum(then, first + distance, last + distance);
    return { score, distance, spread, share: score / possible };
  }
  // The most votes for any other distance, up or down.
  function second(distance, votes) {
    let most = 0;
    for (let shift = 2 - farthest; shift < farthest; shift++) {
      const i = farthest + shift;
      if (Math.abs(shift - distance) > 3 && Math.abs(shift) > 1)
        most = Math.max(most, votes[i] + votes[i - 1], votes[i] + votes[i + 1]);
    }
    return most;
  }
  // Reject ambiguous periodic patterns and motion in the opposite direction.
  // A long scroll leaves less to compare, so the share that fits counts too. On
  // many pages, pictures and ads change meanwhile, and a smaller share fits. It
  // must then be much, in more parts, and far ahead of any other distance.
  function moved(way) {
    const forward = best(way),
      back = best(-way);
    // A page can scroll beside a video. What's around the pointer must take
    // part, and nothing there may fit another distance better.
    if (near) {
      const i = farthest + forward.distance;
      const both = near.votes[i] + (near.votes[i + way] || 0);
      if (
        both < near.total * 0.01 ||
        both < second(forward.distance, near.votes)
      )
        return false;
    }
    if (
      forward.score >= 5 &&
      forward.share >= 0.4 &&
      forward.score * forward.share > back.score * back.share * 3
    )
      return true;
    return (
      forward.score >= 20 &&
      forward.share >= 0.2 &&
      forward.spread &&
      forward.score > second(forward.distance, votes) * 3
    );
  }
  const way = Math.sign(dy);
  const began = performance.now();
  let near = null;
  // Start at the pointer and look outward, also across blank space. Whatever
  // stayed belongs to another pane, or to one that didn't scroll. Stop there.
  const start = Math.min(width - wide, Math.max(0, cx - (wide >> 1)));
  if (look(start, 1)) return false;
  const open = [true, true];
  // Another pane beside this one can have a text where this one is blank.
  const rooms = [
    [top, bottom],
    [top, bottom],
  ];
  for (let i = 1; open.includes(true); i++) {
    // The first columns can be full of what came into view with a long scroll.
    if (i > 2 && total >= enough) {
      if (moved(way)) return true;
      near ??= { votes: votes.slice(), total };
      if (performance.now() - began > patience) return null;
    }
    for (const side of [0, 1]) {
      const left = start + (side ? i : -i) * wide;
      if (!total) [top, bottom] = rooms[side];
      open[side] &&=
        left >= 0 &&
        left + wide <= width &&
        !look(left, 1 << (1 + ((2 * i + side) % 30)));
      if (!total) rooms[side] = [top, bottom];
    }
  }
  return moved(way) || (near && !moved(-way) ? null : false);
}
const scrollMoved = (...pictures) => compare(...pictures) === true;
function scrollCheck(nativeImage) {
  function decode(frame) {
    const image = nativeImage.createFromDataURL(frame);
    if (image.isEmpty()) return null;
    return { ...image.getSize(), bytes: image.toBitmap() };
  }
  return (before, after, at) => compare(decode(before), decode(after), at);
}
module.exports = { compare, scrollCheck, scrollMoved };
