/**
 * 決定論的疑似乱数生成器 (Mulberry32)
 * 同じ seed と同じ Command 列なら完全に同じ盤面・問題・結果になる。
 */
export class PRNG {
  constructor(seedInput) {
    this.seedStr = String(seedInput ?? 'zero-trust-default');
    this.state = hashSeed(this.seedStr);
  }

  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(min, max) {
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    return Math.floor(this.next() * (hi - lo + 1)) + lo;
  }

  pick(arr) {
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.floor(this.next() * arr.length)];
  }

  shuffle(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  chance(probability) {
    return this.next() < probability;
  }

  hex(length = 4) {
    let out = '';
    for (let i = 0; i < length; i++) {
      out += this.int(0, 15).toString(16);
    }
    return out;
  }
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
