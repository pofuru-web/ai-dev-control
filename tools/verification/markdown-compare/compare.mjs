/* global performance, URL */
// Markdown 描画方式 A/B/C の比較ハーネス（合成サンプルのみ。製品コードではない）。
// 実行: B（react-markdown）は依存が必要なため、リポジトリの外の作業ディレクトリで
//   npm install --ignore-scripts react react-dom react-markdown remark-gfm の後、このフォルダの 3 ファイルをコピーして node compare.mjs
//   （リポジトリの package.json は変更しない）。B が読めない場合は A / C のみを実行し、B は「未実行」と出力する。
// 判定: 違反が 1 件でもあれば終了コード 1（検証失敗を成功扱いにしない）。
import process from 'node:process';
import console from 'node:console';
import { samples, attacks } from './samples.mjs';
import { renderA } from './limited-md.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const renderC = (md) => `<pre>${esc(md)}</pre>`;
const methods = { A: renderA, C: renderC };
try {
  const React = (await import('react')).default; const { renderToStaticMarkup } = await import('react-dom/server');
  const Markdown = (await import('react-markdown')).default; const gfm = (await import('remark-gfm')).default;
  methods.B_default = (md) => renderToStaticMarkup(React.createElement(Markdown, { remarkPlugins: [gfm] }, md));
  // B の強化設定: 画像を出さない・https のみ（new URL() の解析結果を使う）。この設定は利用側の責任になる。
  const urlTransform = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password ? x.href : ''; } catch { return ''; } };
  const hardenedB = (md) => renderToStaticMarkup(React.createElement(Markdown, { remarkPlugins: [gfm], disallowedElements: ['img'], urlTransform }, md));
  methods.B_hardened = hardenedB;
} catch (e) { console.log('B 未実行:', String(e.message).slice(0, 80)); }

const violations = [];
// 検査は「実際のタグ」にだけ掛ける。エスケープされた文字（&lt;img onerror=...）は無害な表示テキストなので、
// 単純な部分一致では誤検出になる（初版でこれが原因の誤検出が出た）。
const danger = [
  [/<script/i, 'script 要素'], [/<img[\s>]/i, 'img 要素（外部画像）'], [/<iframe/i, 'iframe'], [/<svg/i, 'svg'], [/<style/i, 'style 要素'], [/<link[\s>]/i, 'link 要素'],
  [/<form/i, 'form'], [/<[a-z][^>]*\son\w+\s*=/i, 'イベント属性'], [/<a\s[^>]*href="(?!https:\/\/|")/i, 'https 以外の href'], [/<[a-z][^>]*\ssrc=/i, 'src 属性（外部読み込み）'], [/<a\s[^>]*href="https:\/\/[^"/]*@/i, '資格情報つき URL'],
];
const rows = [];
for (const [name, fn] of Object.entries(methods)) {
  let blocked = 0;
  for (const a of attacks) {
    let html; try { html = fn(a); } catch (e) { html = null; violations.push(`${name}: 例外 ${e.message} (${a.slice(0, 30)})`); continue; }
    // 属性値の中身（エスケープ済みの表示テキスト。例: title="x&quot; onmouseover=..."）は属性名として扱わない
    const norm = html.replace(/="[^"]*"/g, '=""');
    const hit = danger.filter(([re, l]) => re.test(/イベント|src/.test(l) ? norm : html)).map(([, l]) => l);
    if (hit.length) violations.push(`${name}: ${hit.join(',')} <- ${a.slice(0, 50)}`); else blocked++;
  }
  const feat = {};
  const ref = fn(samples.instruction);
  feat.table = /<table/.test(ref); feat.codeBlock = /<pre>/.test(ref) && /<code/.test(ref); feat.checklist = /type="checkbox"/.test(ref);
  feat.nested = (ref.match(/<ul[\s>]/g) || []).length >= 3; feat.japanese = ref.includes('開発指示書') && ref.includes('日本語');
  feat.singleNewlineBreak = /<br/.test(ref); feat.unsupportedShownAsText = fn(samples.unsupported).includes('脚注');
  const big = Object.values(samples).join('\n\n').repeat(60); const t0 = performance.now(); for (let k = 0; k < 5; k++) fn(big); const ms = (performance.now() - t0) / 5;
  rows.push({ method: name, attackCases: attacks.length, attacksNeutralised: blocked, ...feat, bigDocChars: big.length, renderMsAvg: Math.round(ms * 10) / 10 });
}
console.table(rows);
// B_default は「既定設定のままでは方針（https のみ・画像なし）を満たさない」ことの記録（所見）であり、検証失敗ではない。
const findings = violations.filter((v) => v.startsWith('B_default'));
const failed = violations.filter((v) => !v.startsWith('B_default'));
const report = { checkedAt: new Date().toISOString(), node: process.version, rows, findingsForDefaultConfig: findings, violations: failed, note: '合成サンプルのみ。実行時間はこの環境（Node 上のサーバー描画）での参考値で、ブラウザ描画の性能ではない' };
console.log(JSON.stringify(report, null, 1));
if (process.argv[2]) (await import('node:fs')).writeFileSync(process.argv[2], JSON.stringify(report, null, 2));
if (failed.length) { console.error(failed.length + ' 件の違反'); process.exitCode = 1; }
