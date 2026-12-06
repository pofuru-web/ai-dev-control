// 重複キーを拒否する厳密な JSON パーサ（Q-05。JSON.parse は重複キーを黙って後勝ちにするため、
// 「同じ入力が別の値として承認される」曖昧さが残る）。キーは \uXXXX の展開後に比較する。
// 制約: 入力の検証用。ストリーミングや巨大入力の最適化はしない。
export function parseStrictJson(text) {
  let i = 0;
  const err = (m) => { throw new SyntaxError(`strict JSON: ${m} at ${i}`); };
  const ws = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i++; };
  function str() {
    const start = i; i++;
    while (i < text.length && text[i] !== '"') { if (text[i] === '\\') i++; i++; }
    if (i >= text.length) err('unterminated string');
    i++;
    return JSON.parse(text.slice(start, i));
  }
  function val() {
    ws(); const c = text[i];
    if (c === '{') {
      i++; const o = Object.create(null), seen = new Set(); ws();
      if (text[i] === '}') { i++; return Object.assign({}, o); }
      for (;;) {
        ws(); if (text[i] !== '"') err('key expected'); const k = str();
        if (seen.has(k)) err(`duplicate key ${JSON.stringify(k)}`); seen.add(k);
        ws(); if (text[i++] !== ':') err(': expected'); o[k] = val(); ws();
        if (text[i] === ',') { i++; continue; } if (text[i] === '}') { i++; break; } err(', or } expected');
      }
      return Object.fromEntries(Object.entries(o));
    }
    if (c === '[') { i++; const a = []; ws(); if (text[i] === ']') { i++; return a; } for (;;) { a.push(val()); ws(); if (text[i] === ',') { i++; continue; } if (text[i] === ']') { i++; break; } err(', or ] expected'); } return a; }
    if (c === '"') return str();
    const m = /^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?|^true|^false|^null/.exec(text.slice(i));
    if (!m) err('unexpected token'); i += m[0].length; return JSON.parse(m[0]);
  }
  const v = val(); ws(); if (i !== text.length) err('trailing data'); return v;
}
