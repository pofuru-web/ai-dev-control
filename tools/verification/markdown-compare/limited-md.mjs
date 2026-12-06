/* global URL */
// 方式 A（自作の限定的レンダラー）の比較用プロトタイプ。製品コードではない。
// 設計意図: 出力は {tag, props, children} の木だけで、HTML 文字列を作らない。
//   製品版ではこの木を React.createElement に渡す（React が文字列をエスケープする）。
//   比較用ハーネスでは、木を許可リスト検査のうえ文字列化して B（react-markdown）と同じ条件で検査する。
// 制約: CommonMark 全体は実装しない。対応外の記法は元の文字のまま表示する（誤変換より安全）。
// 不変条件: ① 出力タグは ALLOWED のみ ② href は https のみ ③ 画像・生 HTML は要素にならない。
export const ALLOWED = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'strong', 'em', 'del', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'input']);
const MAX_DEPTH = 20;
const el = (tag, props, children) => ({ tag, props: props || {}, children: children || [] });

/** https の絶対 URL だけを返す。new URL() の解析結果（href）を使い、生の文字列は使わない。 */
export function safeHref(raw) {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    return u.href;
  } catch { return null; }
}

export function inline(src) {
  const out = []; let i = 0; let buf = '';
  const flush = () => { if (buf) { out.push(buf); buf = ''; } };
  while (i < src.length) {
    const rest = src.slice(i);
    let m;
    if ((m = /^`([^`\n]+)`/.exec(rest))) { flush(); out.push(el('code', {}, [m[1]])); i += m[0].length; continue; }
    if ((m = /^\*\*([^*\n]+)\*\*/.exec(rest))) { flush(); out.push(el('strong', {}, inline(m[1]))); i += m[0].length; continue; }
    if ((m = /^~~([^~\n]+)~~/.exec(rest))) { flush(); out.push(el('del', {}, inline(m[1]))); i += m[0].length; continue; }
    if ((m = /^\*([^*\n]+)\*/.exec(rest))) { flush(); out.push(el('em', {}, inline(m[1]))); i += m[0].length; continue; }
    if ((m = /^!\[([^\]\n]*)\]\(([^)\s]*)\)/.exec(rest))) { flush(); out.push(`画像: ${m[1]} (${m[2]})`); i += m[0].length; continue; } // 画像は描画しない
    if ((m = /^\[([^\]\n]+)\]\(([^)\s]*)\)/.exec(rest))) {
      const href = safeHref(m[2]);
      flush();
      if (href) out.push(el('a', { href, target: '_blank', rel: 'noopener noreferrer nofollow' }, inline(m[1]))); else out.push(`${m[1]} (${m[2]})`);
      i += m[0].length; continue;
    }
    buf += src[i]; i++;
  }
  flush(); return out;
}
const withBreaks = (text) => text.split('\n').flatMap((l, k) => (k ? [el('br'), ...inline(l)] : inline(l)));

export function parse(md, depth = 0) {
  if (depth > MAX_DEPTH) return [md];
  const lines = md.replace(/\r\n?/g, '\n').split('\n'); const out = []; let i = 0;
  const isBlank = (l) => /^\s*$/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    let m;
    if ((m = /^(```+)\s*([\w-]*)\s*$/.exec(line))) {
      const buf = []; i++;
      while (i < lines.length && !lines[i].startsWith(m[1])) buf.push(lines[i++]);
      i++; out.push(el('pre', {}, [el('code', m[2] ? { lang: m[2] } : {}, [buf.join('\n')])])); continue;
    }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line))) { out.push(el('h' + m[1].length, {}, inline(m[2]))); i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { out.push(el('hr')); i++; continue; }
    if (/^>\s?/.test(line)) { const buf = []; while (i < lines.length && /^>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^>\s?/, '')); out.push(el('blockquote', {}, parse(buf.join('\n'), depth + 1))); continue; }
    if (line.includes('|') && i + 1 < lines.length && /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
      const head = cells(line); i += 2; const rows = [];
      while (i < lines.length && lines[i].includes('|') && !isBlank(lines[i])) rows.push(cells(lines[i++]));
      out.push(el('table', {}, [el('thead', {}, [el('tr', {}, head.map((c) => el('th', {}, inline(c))))]), el('tbody', {}, rows.map((r) => el('tr', {}, r.map((c) => el('td', {}, inline(c))))))])); continue;
    }
    if ((m = /^(\s*)([-*+]|\d+\.)\s+/.exec(line))) {
      const base = m[1].length; const ordered = /\d/.test(m[2]); const items = [];
      while (i < lines.length && !isBlank(lines[i])) {
        const mm = /^(\s*)([-*+]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (mm && mm[1].length === base) {
          const task = /^\[([ xX])\]\s+(.*)$/.exec(mm[3]); const kids = []; i++;
          const sub = [];
          while (i < lines.length && !isBlank(lines[i]) && (/^\s*/.exec(lines[i])[0].length > base)) sub.push(lines[i++]);
          const content = task ? [el('input', { type: 'checkbox', disabled: true, checked: task[1] !== ' ' }), ...inline(task[2])] : inline(mm[3]);
          if (sub.length) kids.push(...parse(sub.join('\n'), depth + 1));
          items.push(el('li', {}, [...content, ...kids]));
        } else break;
      }
      out.push(el(ordered ? 'ol' : 'ul', {}, items)); continue;
    }
    const buf = [];
    while (i < lines.length && !isBlank(lines[i]) && !/^(#{1,6}\s|```|>|\s*([-*+]|\d+\.)\s)/.test(lines[i])) buf.push(lines[i++]);
    if (!buf.length) { buf.push(lines[i++]); }
    out.push(el('p', {}, withBreaks(buf.join('\n'))));
  }
  return out;
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** 比較用の文字列化。許可リスト外のタグが木にあれば例外（不変条件①の強制）。 */
export function toHtml(nodes) {
  return nodes.map((n) => {
    if (typeof n === 'string') return esc(n);
    if (!ALLOWED.has(n.tag)) throw new Error('disallowed tag: ' + n.tag);
    const attrs = Object.entries(n.props).filter(([, v]) => v !== false).map(([k, v]) => (v === true ? ` ${k}` : ` ${k}="${esc(v)}"`)).join('');
    if (['br', 'hr', 'input'].includes(n.tag)) return `<${n.tag}${attrs}>`;
    return `<${n.tag}${attrs}>${toHtml(n.children)}</${n.tag}>`;
  }).join('');
}
export const renderA = (md) => toHtml(parse(md));
