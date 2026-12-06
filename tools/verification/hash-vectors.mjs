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

const INPUT_KEYS = ['docId', 'docType', 'revNo', 'projectId', 'taskId', 'authorAgentId', 'title', 'body', 'git', 'links', 'reviewOutcome', 'acceptanceResult', 'hashVersion'];
const DOC_TYPES = ['instruction', 'report', 'review', 'fix_instruction', 'acceptance', 'handover'];
const LINK_KEYS = ['kind', 'targetDocId', 'targetRevNo'];
function checkFields(value, keys) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error('unknown key: ' + key);
    if (value[key] === undefined) throw new Error('undefined is not allowed');
  }
}
function positiveInteger(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error('positive safe integer required');
}
function id(value) {
  assertWellFormed(value, 'id');
  if (!value.length) throw new Error('empty id');
}
function outcome(type, expectedType, value, allowed) {
  if (value == null) return null;
  if (type !== expectedType || !allowed.includes(value)) throw new Error('invalid outcome');
  return value;
}

/** 不変条件: 入力時点で整形式 Unicode のみ（孤立サロゲートは保存前に拒否する。TextEncoder は U+FFFD に置換して衝突するため）。 */
function assertWellFormed(s, what) {
  if (typeof s !== 'string' || !s.isWellFormed()) throw new Error(`${what}: not a well-formed Unicode string`);
}
/** 本文は改行だけを正規化する（CRLF / CR → LF）。Unicode 正規化（NFC 等）は行わない: 利用者が入力した文字列を保つため。 */
export const normalizeBody = (b) => { assertWellFormed(b, 'body'); return b.replace(/^\uFEFF+/, '').replace(/\r\n?/g, '\n'); }; // 先頭の BOM は除去（v0.2 初版の仕様を維持）
/** タイトルは改行・タブを含められない（保存前の検証で拒否）。ここでは検査のみ。 */
export function checkTitle(t) { assertWellFormed(t, 'title'); if (/[\r\n\t\u0085\u2028\u2029]/.test(t)) throw new Error('title: newline/tab not allowed'); return t; }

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
    for (const key of Object.keys(v)) assertWellFormed(key, 'key');
    return '{' + Object.keys(v).sort(cmpCodePoint).map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
  }
  throw new Error('unsupported type ' + typeof v);
}

/** 承認が固定する情報（hashVersion 1）。ここに無い項目（作成時刻・派生状態・機密フラグ・アーカイブ状態など）は変更しても同じ版のまま。 */
export function revisionPayload(r) {
  checkFields(r, INPUT_KEYS);
  if (!DOC_TYPES.includes(r.docType) || (Object.hasOwn(r, 'hashVersion') && r.hashVersion !== HASH_VERSION)) throw new Error('invalid type or hash version');
  id(r.docId);
  id(r.projectId);
  for (const value of [r.taskId, r.authorAgentId]) if (value != null) id(value);
  positiveInteger(r.revNo);
  const git = r.git ?? null;
  if (git !== null) {
    checkFields(git, GIT_KEYS);
    for (const [key, value] of Object.entries(git)) {
      if (value === null) continue;
      if (key === 'issueNumber' || key === 'prNumber') positiveInteger(value);
      else assertWellFormed(value, key);
    }
  }
  if (Object.hasOwn(r, 'links') && !Array.isArray(r.links)) throw new Error('links must be an array');
  const gitFixed = git === null ? null : Object.fromEntries(GIT_KEYS.map((k) => [k, git[k] ?? null]));
  const links = (r.links ?? []).map((l) => {
    checkFields(l, LINK_KEYS);
    id(l.targetDocId);
    positiveInteger(l.targetRevNo);
    if (!LINK_KINDS.has(l.kind)) throw new Error('link kind');
    return { kind: l.kind, targetDocId: l.targetDocId, targetRevNo: l.targetRevNo };
  });
  // 重複リンク（kind・対象が同じ）は保存前に拒否する（並べ替え後の同一性を曖昧にしないため）
  if (new Set(links.map((l) => JSON.stringify([l.kind, l.targetDocId, l.targetRevNo]))).size !== links.length) throw new Error('duplicate links');
  links.sort((a, b) => cmpCodePoint(a.kind, b.kind) || cmpCodePoint(a.targetDocId, b.targetDocId) || a.targetRevNo - b.targetRevNo);
  return {
    hashVersion: HASH_VERSION, docId: r.docId, docType: r.docType, revNo: r.revNo, projectId: r.projectId, taskId: r.taskId ?? null,
    authorAgentId: r.authorAgentId ?? null, title: checkTitle(r.title), body: normalizeBody(r.body), git: gitFixed, links,
    reviewOutcome: outcome(r.docType, 'review', r.reviewOutcome, ['approved', 'changes_requested', 'rejected', 'info']),
    acceptanceResult: outcome(r.docType, 'acceptance', r.acceptanceResult, ['passed', 'failed', 'partial']), // 種別が違えば null（省略しない）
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
  { name: 'links-sorted', rev: { ...base, docType: 'review', links: [{ kind: 'reviews', targetDocId: 'doc_0003', targetRevNo: 2 }, { kind: 'related', targetDocId: 'doc_0002', targetRevNo: 1 }] } },
  { name: 'links-reordered-same-hash', rev: { ...base, docType: 'review', links: [{ kind: 'related', targetDocId: 'doc_0002', targetRevNo: 1 }, { kind: 'reviews', targetDocId: 'doc_0003', targetRevNo: 2 }] } },
  { name: 'bom-stripped', rev: { ...base, body: '\uFEFF本文です。' } },
  { name: 'multiple-bom', rev: { ...base, body: '\uFEFF\uFEFF本文です。' } },
  { name: 'optional-id-omitted', rev: Object.fromEntries(Object.entries(base).filter(([key]) => key !== 'authorAgentId')) },
  { name: 'review-outcome', rev: { ...base, docType: 'review', reviewOutcome: 'changes_requested' } },
  { name: 'escape-chars', rev: { ...base, body: 'quote " backslash \\ tab\t ctrl\u0001 line-sep  end' } },
];

const rejected = [
  { name: 'isolated-surrogate', input: { ...base, body: 'a\ud800b' } },
  { name: 'title-unicode-linebreak', input: { ...base, title: 'a\u2028b' } },
  { name: 'title-newline', input: { ...base, title: 'a\nb' } },
  { name: 'unsafe-integer', input: { ...base, revNo: Number.MAX_SAFE_INTEGER + 1 } },
  { name: 'fraction', input: { ...base, revNo: 1.5 } },
  { name: 'zero-revision', input: { ...base, revNo: 0 } },
  { name: 'negative-zero-source', rawJson: JSON.stringify({ ...base, revNo: 0 }).replace('"revNo":0', '"revNo":-0') },
  { name: 'unknown-field', input: { ...base, unknown: true } },
  { name: 'wrong-outcome', input: { ...base, reviewOutcome: 'approved' } },
  { name: 'conditional-outcome', input: { ...base, docType: 'review', reviewOutcome: 'conditional' } },
  { name: 'duplicate-link', input: { ...base, links: Array(2).fill({ kind: 'related', targetDocId: 'd', targetRevNo: 1 }) } },
];

if (process.argv[1]?.endsWith('hash-vectors.mjs')) {
  const result = vectors.map(({ name, rev }) => ({ name, input: rev, canonical: canonicalOf(rev), sha256: hashOf(rev) }));
  const rejectionVectors = rejected.map((entry) => ({ ...entry, expected: 'reject' }));
  // JavaScript 固有の入力と、JSON の字句境界も仕様に含める。
  rejectionVectors.push(
    { name: 'explicit-undefined', operation: 'set taskId to undefined', input: base, expected: 'reject' },
    { name: 'duplicate-json-key', rawJson: JSON.stringify(base).replace('"revNo":1', '"revNo":1,"rev\\u004eo":2'), expected: 'reject' },
  );
  const expectedFile = { hashVersion: HASH_VERSION, vectors: result, rejected: rejectionVectors };
  const args = process.argv.slice(2);
  if (args[0] === '--write') fs.writeFileSync(args[1], JSON.stringify(expectedFile, null, 2) + '\n');
  const problems = [];
  function mustReject(name, fn) {
    try { fn(); problems.push(name + ': unexpectedly accepted'); } catch { /* 想定した拒否 */ }
  }
  const byName = new Map(result.map((row) => [row.name, row.sha256]));
  for (const [a, b] of [['crlf-cr-normalized-to-lf', 'same-as-crlf-but-lf'], ['git-key-order-independent', 'git-partial-null-filled'],
    ['links-sorted', 'links-reordered-same-hash'], ['bom-stripped', 'ja-basic'], ['multiple-bom', 'ja-basic'], ['optional-id-omitted', 'ja-basic']]) {
    if (byName.get(a) !== byName.get(b)) problems.push(a + ': 正準化結果が不一致');
  }
  if (byName.get('nfc-composed') === byName.get('nfd-decomposed-differs-from-nfc')) problems.push('NFC/NFD が一致');
  for (const { name, input, rawJson } of rejected) mustReject(name, () => hashOf(input ?? JSON.parse(rawJson)));
  mustReject('explicit-undefined', () => hashOf({ ...base, taskId: undefined }));
  if (canonicalJson(-0) !== '0') problems.push('汎用整数の -0 が正準化されない');
  if (args[0] === '--check') {
    const fixed = JSON.parse(fs.readFileSync(args[1], 'utf8'));
    if (JSON.stringify(fixed) !== JSON.stringify(expectedFile)) problems.push('固定ベクトルの入力または期待値が不一致');
  }
  if (problems.length) {
    console.error(problems.join('\n'));
    process.exitCode = 1;
  } else console.log(`正準化 ${result.length} 件、Node の入力拒否 ${rejected.length + 1} 件を確認`);
}
