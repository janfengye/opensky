// Whether a voice may be in 16 kHz sound. Voices repeat 80 to 400 times a second.
// Doors, coughs and keys don't, and neither does a whisper.
function voiced(data) {
  const size = 512, // 32 ms
    reach = 200,
    parts = [];
  for (let at = 0; at + size + reach <= data.length / 2; at += 320) {
    let sum = 0,
      change = 0,
      last = data.readInt16LE(at * 2);
    for (let i = 1; i < size; i++) {
      const now = data.readInt16LE((at + i) * 2);
      sum += now * now;
      change += (now - last) ** 2;
      last = now;
    }
    // A high tone, such as cutlery, repeats as well.
    parts.push({ at, level: sum / size, low: change < sum * 0.6 });
  }
  const levels = parts.map(({ level }) => level).sort((a, b) => a - b);
  const room = levels[Math.floor(levels.length / 10)] ?? 0;
  let found = 0;
  for (const { at, level, low } of parts) {
    if (!low || level < Math.max(150 ** 2, room * 2.5)) continue;
    const samples = [];
    for (let i = 0; i < size + reach; i += 2)
      samples.push(data.readInt16LE((at + i) * 2));
    for (let lag = 20; lag <= reach / 2; lag++) {
      let both = 0,
        one = 0,
        other = 0;
      for (let i = 0; i < size / 2; i++) {
        both += samples[i] * samples[i + lag];
        one += samples[i] ** 2;
        other += samples[i + lag] ** 2;
      }
      if (both > 0.75 * Math.sqrt(one * other)) {
        // The shortest word has more than twice as many.
        if (++found === 4) return true;
        break;
      }
    }
  }
  return false;
}
module.exports = { voiced };
