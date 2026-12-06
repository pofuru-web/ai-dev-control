/* global TextEncoder */
// 承認ハッシュ（contentHash）の正準化の参照実装とテストベクトル（設計用。製品コードではない）。
// 仕様の正本は docs/v0.2/approval-and-hash-spec.md。この実装は「仕様を曖昧さなく実装できること」と
// 固定ベクトルの再現性（Node と別言語の Python で同じ値になること）を確認するためのもの。
// 使い方: node tools/verification/hash-vectors.mjs [--write docs/v0.2/hash-vectors.json | --check docs/v0.2/hash-vectors.json]
import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import process from 'node:process';
import console from 'node:console';

export const HASH_VERSION = 1;
const GIT_KEYS = ['baseCommit', 'branch', 'headCommit', 'issueNumber', 'prNumber', 'prUrl', 'repo']; // 固定のキー集合。未設定は省略せず null
const LINK_KINDS = new Set(['responds_to', 'reviews', 'requests_fix', 'accepts', 'supersedes', 'related']); // document-data-model.md 4.3 と同じ集合

/** 不変条件: 入力時点で整形式 Unicode のみ（孤立サロゲートは保存前に拒否する。TextEncoder は U+FFFD に置換して衝突するため）。 */
function assertWellFormed(s, what) {
  if (typeof s !== 'string' || !s.isWellFormed()) throw new Error(`${what}: not a well-formed Unicode string`);
}
/** 本文は改行だけを正規化する（CRLF / CR → LF）。Unicode 正規化（NFC 等）は行わない: 利用者が入力した文字列を保つため。 */
export const normalizeBody = (b) => { assertWellFormed(b, 'body'); return b.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); }; // 先頭の BOM は除去（v0.2 初版の仕様を維持）
/** タイトルは改行・タブを含められない（保存前の検証で拒否）。ここでは検査のみ。 */
export function checkTitle(t) { assertWellFormed(t, 'title'); if (/[\r\n\t]/.test(t)) throw new Error('title: newline/tab not allowed'); return t; }

const cmpCodePoint = (a, b) => { const x = Buffer.from(a, 'utf8'); const y = Buffer.from(b, 'utf8'); return Buffer.compare(x, y); }; // UTF-8 のバイト順 = コードポイント順

/** 正準 JSON（RFC 8785 に倣う）: キーはコードポイント順、空白なし、整数のみ、文字列は JSON.stringify（整形式のみ）。 */
export function canonicalJson(v) {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') { if (!Number.isSafeInteger(v)) throw new Error('number: only safe integers'); return String(v); }
  if (typeof v === 'string') { assertWellFormed(v, 'string'); return JSON.stringify(v); }
  if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
  if (typeof v === 'object') {
    if (Object.values(v).some((x) => x === undefined)) throw new Error('undefined is not allowed (use null)');
    return '{' + Object.keys(v).sort(cmpCodePoint).map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  }
  throw new Error('unsupported type ' + typeof v);
}

/** 承認が固定する情報（hashVersion 1）。ここに無い項目（作成時刻・派生状態・機密フラグ・アーカイブ状態など）は変更しても同じ版のまま。 */
export function revisionPayload(r) {
  const git = r.git ?? null;
  if (git) for (const k of Object.keys(git)) if (!GIT_KEYS.includes(k)) throw new Error('git: unknown key ' + k);
  const gitFixed = git === null ? null : Object.fromEntries(GIT_KEYS.map((k) => [k, git[k] ?? null]));
  const links = (r.links ?? []).map((l) => {
    if (!LINK_KINDS.has(l.kind)) throw new Error('link kind');
    return { kind: l.kind, targetDocId: l.targetDocId, targetRevNo: l.targetRevNo };
  });
  // 重複リンク（kind・対象が同じ）は保存前に拒否する（並べ替え後の同一性を曖昧にしないため）
  if (new Set(links.map((l) => `${l.kind}|${l.targetDocId}|${l.targetRevNo}`)).size !== links.length) throw new Error('duplicate links');
  links.sort((a, b) => cmpCodePoint(a.kind, b.kind) || cmpCodePoint(a.targetDocId, b.targetDocId) || a.targetRevNo - b.targetRevNo);
  return {
    hashVersion: HASH_VERSION, docId: r.docId, docType: r.docType, revNo: r.revNo, projectId: r.projectId, taskId: r.taskId ?? null,
    authorAgentId: r.authorAgentId ?? null, title: checkTitle(r.title), body: normalizeBody(r.body), git: gitFixed, links,
    reviewOutcome: r.reviewOutcome ?? null, acceptanceResult: r.acceptanceResult ?? null, // 種別が違えば null（省略しない）
  };
}
export const canonicalOf = (r) => canonicalJson(revisionPayload(r));
export const hashOf = (r) => crypto.createHash('sha256').update(new TextEncoder().encode(canonicalOf(r))).digest('hex');

const base = { docId: 'doc_0001', docType: 'instruction', revNo: 1, projectId: 'prj_a', taskId: 'tsk_1', authorAgentId: null, title: '開発指示書', body: '本文です。', git: null, links: [] };
export const vectors = [
  { name: 'ja-basic', rev: base },
  { name: 'en-basic', rev: { ...base, title: 'Instruction', body: 'Hello, world.' } },
  { name: 'mixed-ja-en-emoji', rev: { ...base, title: 'Report A-F', body: '# 結果\nPass ✅ 𠮷野家 😀\n' } },
  { name: 'crlf-cr-normalized-to-lf', rev: { ...base, body: '一行目\r\n二行目\r三行目\n' } },
  { name: 'same-as-crlf-but-lf', rev: { ...base, body: '一行目\n二行目\n三行目\n' } },
  { name: 'nfc-composed', rev: { ...base, body: '\u30AC' } },
  { name: 'nfd-decomposed-differs-from-nfc', rev: { ...base, body: '\u30AB\u3099' } },
  { name: 'git-partial-null-filled', rev: { ...base, git: { repo: 'o/r', prNumber: 12 } } },
  { name: 'git-key-order-independent', rev: { ...base, git: { prNumber: 12, repo: 'o/r' } } },
  { name: 'links-sorted', rev: { ...base, links: [{ kind: 'reviews', targetDocId: 'doc_0003', targetRevNo: 2 }, { kind: 'related', targetDocId: 'doc_0002', targetRevNo: 1 }] } },
  { name: 'links-reordered-same-hash', rev: { ...base, links: [{ kind: 'related', targetDocId: 'doc_0002', targetRevNo: 1 }, { kind: 'reviews', targetDocId: 'doc_0003', targetRevNo: 2 }] } },
  { name: 'bom-stripped', rev: { ...base, body: '\uFEFF本文です。' } },
  { name: 'review-outcome', rev: { ...base, docType: 'review', reviewOutcome: 'conditional' } },
  { name: 'escape-chars', rev: { ...base, body: 'quote " backslash \\ tab\t ctrl\u0001 line-sep  end' } },
];

if (process.argv[1] && process.argv[1].endsWith('hash-vectors.mjs')) {
  const result = vectors.map((v) => ({ name: v.name, canonical: canonicalOf(v.rev), sha256: hashOf(v.rev) }));
  const byName = Object.fromEntries(result.map((r) => [r.name, r.sha256]));
  const problems = [];
  if (byName['crlf-cr-normalized-to-lf'] !== byName['same-as-crlf-but-lf']) problems.push('改行の正規化: CRLF/CR 入力と LF 入力が一致しない');
  if (byName['git-key-order-independent'] !== byName['git-partial-null-filled']) problems.push('git のキー順に依存している');
  if (byName['links-sorted'] !== byName['links-reordered-same-hash']) problems.push('リンクの並びに依存している');
  if (byName['bom-stripped'] !== byName['ja-basic']) problems.push('BOM の除去が効いていない');
  if (byName['review-outcome'] === byName['ja-basic']) problems.push('reviewOutcome がハッシュに反映されていない');
  if (byName['nfc-composed'] === byName['nfd-decomposed-differs-from-nfc']) problems.push('NFC と NFD が同一（Unicode 正規化をしない仕様と矛盾）');
  for (const bad of [{ ...base, body: 'a\ud800b' }, { ...base, title: 'a\nb' }, { ...base, revNo: 1.5 }, { ...base, links: [{ kind: 'related', targetDocId: 'd', targetRevNo: 1 }, { kind: 'related', targetDocId: 'd', targetRevNo: 1 }] }, { ...base, links: [{ kind: 'derived_from', targetDocId: 'd', targetRevNo: 1 }] }]) { try { hashOf(bad); problems.push('拒否されるべき入力が通った'); } catch { /* 期待どおり拒否 */ } }
  const args = process.argv.slice(2);
  if (args[0] === '--write') fs.writeFileSync(args[1], JSON.stringify({ hashVersion: HASH_VERSION, note: 'tools/verification/hash-vectors.mjs が生成。Python（hashlib）でも canonical の SHA-256 が一致することを確認する', vectors: result }, null, 2) + '\n');
  if (args[0] === '--check') {
    const exp = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    for (const e of exp.vectors) { const g = byName[e.name]; if (g !== e.sha256) problems.push(`${e.name}: 期待と不一致`); }
  }
  console.log(JSON.stringify(result.map((r) => ({ name: r.name, sha256: r.sha256 })), null, 1));
  if (problems.length) { console.error(problems.join('\n')); process.exitCode = 1; } else console.log('OK: 性質の検査を通過');
}
