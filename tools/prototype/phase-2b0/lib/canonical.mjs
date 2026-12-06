// 承認ハッシュの正準化（docs/v0.2/approval-and-hash-spec.md 4 章の試作実装。製品コードではない）。
// 設計意図: 「意味が失われる入力」を正準化の前に拒否する（Q-05）。疎な配列・undefined・NaN・Map/Set・Date・
//   プロトタイプ汚染・孤立サロゲートは、JSON 化で黙って別の値に変わるため、ハッシュの衝突や不一致の原因になる。
// 制約: 数値は安全な整数のみ。Unicode の正規化（NFC/NFD）は行わない（利用者の入力を保つ判断）。
export const HASH_VERSION = 1;
const GIT_KEYS = ['baseCommit', 'branch', 'headCommit', 'issueNumber', 'prNumber', 'prUrl', 'repo'];
export const LINK_KINDS = ['responds_to', 'reviews', 'requests_fix', 'accepts', 'supersedes', 'related'];
const enc = new TextEncoder();

export class RejectedInput extends Error { constructor(msg) { super(msg); this.name = 'RejectedInput'; } }
const bad = (m) => { throw new RejectedInput(m); };

// isWellFormed が無い環境（古い Safari/Firefox 等）向けの代替: 孤立サロゲートを走査で検出
const isWF = (s) => (typeof s.isWellFormed === 'function' ? s.isWellFormed() : !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s));
const wellFormed = (s, what) => { if (typeof s !== 'string' || !isWF(s)) bad(`${what}: not a well-formed Unicode string`); };
export const cmpUtf8 = (a, b) => { const x = enc.encode(a), y = enc.encode(b); const n = Math.min(x.length, y.length); for (let i = 0; i < n; i++) if (x[i] !== y[i]) return x[i] - y[i]; return x.length - y.length; };

/** 正準 JSON。入力は「プレーンな JSON 値」だけを受け付ける。 */
export function canonicalJson(v, path = '$') {
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean': return v ? 'true' : 'false';
    case 'number': if (!Number.isSafeInteger(v)) bad(`${path}: only safe integers`); return String(v); // -0 は "0"
    case 'string': wellFormed(v, path); return JSON.stringify(v);
    case 'undefined': return bad(`${path}: undefined (use null)`);
    case 'object': break;
    default: return bad(`${path}: unsupported type ${typeof v}`); // bigint / symbol / function
  }
  if (Array.isArray(v)) {
    if (Object.keys(v).length !== v.length) bad(`${path}: sparse array or extra properties`); // 穴・追加プロパティ
    for (let i = 0; i < v.length; i++) if (!(i in v)) bad(`${path}[${i}]: hole`);
    return '[' + v.map((x, i) => canonicalJson(x, `${path}[${i}]`)).join(',') + ']';
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) bad(`${path}: non-plain object`); // Map / Set / Date / class
  if (Object.getOwnPropertySymbols(v).length) bad(`${path}: symbol keys`);
  const keys = Object.keys(v);
  if (keys.includes('__proto__')) bad(`${path}: __proto__ key`);
  return '{' + keys.sort(cmpUtf8).map((k) => { wellFormed(k, `${path}.<key>`); return JSON.stringify(k) + ':' + canonicalJson(v[k], `${path}.${k}`); }).join(',') + '}';
}

export const normalizeBody = (b) => { wellFormed(b, 'body'); return b.replace(/^\uFEFF+/, '').replace(/\r\n?/g, '\n'); }; // 先頭の BOM（複数可）を除去し、CRLF/CR を LF に
export function checkTitle(t) { wellFormed(t, 'title'); if (/[\r\n\t\u0085\u2028\u2029]/.test(t)) bad('title: line break/tab not allowed'); return t; }

// --- 入力の形の検査（docs/v0.2/approval-and-hash-spec.md と tools/verification/hash-vectors.mjs の最新の仕様に合わせる）
const INPUT_KEYS = ['docId', 'docType', 'revNo', 'projectId', 'taskId', 'authorAgentId', 'title', 'body', 'git', 'links', 'reviewOutcome', 'acceptanceResult', 'hashVersion'];
const DOC_TYPES = ['instruction', 'report', 'review', 'fix_instruction', 'acceptance', 'handover'];
const LINK_KEYS = ['kind', 'targetDocId', 'targetRevNo'];
function plainObject(v, what) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) bad(`${what}: object required`);
  const p = Object.getPrototypeOf(v); if (p !== Object.prototype && p !== null) bad(`${what}: non-plain object`);
  if (Object.getOwnPropertySymbols(v).length) bad(`${what}: symbol keys`);
}
function fields(v, keys, what) {
  plainObject(v, what);
  for (const k of Object.keys(v)) { if (!keys.includes(k)) bad(`${what}: unknown key ${k}`); if (v[k] === undefined) bad(`${what}.${k}: undefined`); }
}
const posInt = (n, what) => { if (!Number.isSafeInteger(n) || n < 1) bad(`${what}: positive safe integer required`); };
const idStr = (s, what) => { wellFormed(s, what); if (!s.length) bad(`${what}: empty id`); };
const outcome = (type, expected, value, allowed, what) => { if (value == null) return null; if (type !== expected || !allowed.includes(value)) bad(`${what}: invalid`); return value; };

export function revisionPayload(r) {
  fields(r, INPUT_KEYS, 'revision');
  if (!DOC_TYPES.includes(r.docType)) bad('docType');
  if (Object.hasOwn(r, 'hashVersion') && r.hashVersion !== HASH_VERSION) bad('hashVersion');
  idStr(r.docId, 'docId'); idStr(r.projectId, 'projectId');
  for (const k of ['taskId', 'authorAgentId']) if (r[k] != null) idStr(r[k], k);
  posInt(r.revNo, 'revNo');
  const git = r.git ?? null;
  if (git !== null) {
    fields(git, GIT_KEYS, 'git');
    for (const [k, v] of Object.entries(git)) { if (v === null) continue; if (k === 'issueNumber' || k === 'prNumber') posInt(v, k); else wellFormed(v, k); }
  }
  if (Object.hasOwn(r, 'links')) { if (!Array.isArray(r.links) || Object.keys(r.links).length !== r.links.length) bad('links: dense array required'); for (let i = 0; i < r.links.length; i++) if (!(i in r.links)) bad('links: hole'); }
  const L = (r.links ?? []).map((l) => { fields(l, LINK_KEYS, 'link'); idStr(l.targetDocId, 'targetDocId'); posInt(l.targetRevNo, 'targetRevNo'); if (!LINK_KINDS.includes(l.kind)) bad('link kind'); return { kind: l.kind, targetDocId: l.targetDocId, targetRevNo: l.targetRevNo }; });
  if (new Set(L.map((l) => JSON.stringify([l.kind, l.targetDocId, l.targetRevNo]))).size !== L.length) bad('duplicate links');
  L.sort((a, b) => cmpUtf8(a.kind, b.kind) || cmpUtf8(a.targetDocId, b.targetDocId) || a.targetRevNo - b.targetRevNo);
  return {
    hashVersion: HASH_VERSION, docId: r.docId, docType: r.docType, revNo: r.revNo, projectId: r.projectId, taskId: r.taskId ?? null,
    authorAgentId: r.authorAgentId ?? null, title: checkTitle(r.title), body: normalizeBody(r.body),
    git: git === null ? null : Object.fromEntries(GIT_KEYS.map((k) => [k, git[k] ?? null])), links: L,
    reviewOutcome: outcome(r.docType, 'review', r.reviewOutcome, ['approved', 'changes_requested', 'rejected', 'info'], 'reviewOutcome'),
    acceptanceResult: outcome(r.docType, 'acceptance', r.acceptanceResult, ['passed', 'failed', 'partial'], 'acceptanceResult'),
  };
}
export const canonicalOf = (r) => canonicalJson(revisionPayload(r));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256Hex = async (text) => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
export const hashRevision = async (r) => sha256Hex(canonicalOf(r));
