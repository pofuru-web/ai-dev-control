// UTF-8 バイト数を、中間バッファを作らずに数える（HR-09）。TextEncoder.encode(s).length は文字列と同じ大きさのバッファを確保するので、
// 検査の「前」に大きな確保をしない用途（行・レコード・入力全体の大きさの判定）にはこちらを使う。孤立サロゲートは U+FFFD（3 バイト）として数え、TextEncoder と一致する。
export function utf8Bytes(s) {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1; else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length && (s.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { n += 4; i++; }
    else n += 3;
  }
  return n;
}
