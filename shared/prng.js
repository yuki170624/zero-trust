/**
 * 決定論的疑似乱数生成器 (Mulberry32)
 * 同じ seed からは常に同じ乱数列を生成する。
 */

export function hashSeed(seedInput) {
  if (typeof seedInput === 'number' && Number.isFinite(seedInput)) {
    return (seedInput >>> 0) || 0x9e3779b9;
  }
  const str = String(seedInput ?? 'zero-trust-default');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) || 0x9e3779b9;
}

export class PRNG {
  constructor(seed) {
    this.initialSeed = hashSeed(seed);
    this.state = this.initialSeed;
  }

  /** 0以上1未満の浮動小数点数 */
  next() {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** min 以上 max 以下の整数 */
  int(min, max) {
    return Math.floor(this.next() * (max - min + 1)) + min;
  }

  /** 配列から1要素を選ぶ */
  pick(array) {
    if (!array || array.length === 0) {
      throw new Error('PRNG.pick requires a non-empty array');
    }
    return array[this.int(0, array.length - 1)];
  }

  /** 配列のシャッフルコピーを返す */
  shuffle(array) {
    const copy = [...array];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = this.int(0, i);
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /** 指定長の16進文字列 */
  hex(length = 8) {
    const chars = '0123456789abcdef';
    let out = '';
    for (let i = 0; i < length; i++) {
      out += chars[this.int(0, chars.length - 1)];
    }
    return out;
  }

  /** 確率判定 (0.0 ~ 1.0) */
  chance(probability) {
    return this.next() < probability;
  }
}
