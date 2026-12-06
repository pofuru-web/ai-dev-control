// 試作の純粋ロジックのテスト（Node 標準の node:test。依存なし）。実行: node --test tools/prototype/phase-2b0/tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { canonicalOf, hashRevision, RejectedInput } from '../lib/canonical.mjs';
import { parseStrictJson } from '../lib/strict-json.mjs';
import { foldApprovals, checkAppend } from '../lib/approval.mjs';
import { mergeCommonAncestor, mergeDivergentBases } from '../lib/merge3.mjs';
import { placeMark, removeMark, PREV, isMark } from '../lib/m2.mjs';

const doc = JSON.parse(fs.readFileSync(new URL('../../../../docs/v0.2/hash-vectors.json', import.meta.url), 'utf8'));

test('#11 ハッシュ: 仕様の固定ベクトル（docs/v0.2/hash-vectors.json）の正準 JSON と SHA-256 が全件一致', async () => {
  assert.ok(doc.vectors.length >= 16);
  for (const v of doc.vectors) {
    assert.equal(canonicalOf(v.input), v.canonical, v.name);
    assert.equal(await hashRevision(v.input), v.sha256, v.name);
  }
});
test('#11 ハッシュ: 性質（改行正規化・キー順・リンク順・NFC≠NFD・BOM・任意 ID の省略）', async () => {
  const h = Object.fromEntries(doc.vectors.map((v) => [v.name, v.sha256]));
  assert.equal(h['crlf-cr-normalized-to-lf'], h['same-as-crlf-but-lf']);
  assert.equal(h['git-key-order-independent'], h['git-partial-null-filled']);
  assert.equal(h['links-sorted'], h['links-reordered-same-hash']);
  assert.notEqual(h['nfc-composed'], h['nfd-decomposed-differs-from-nfc']);
  assert.equal(h['bom-stripped'], h['ja-basic']); assert.equal(h['multiple-bom'], h['ja-basic']); assert.equal(h['optional-id-omitted'], h['ja-basic']);
});
const base = doc.vectors[0].input;
test('Q-05 仕様の拒否ベクトルはすべて拒否される（生 JSON は重複キーを拒否する厳密パーサで読む）', () => {
  for (const r of doc.rejected) {
    assert.throws(() => {
      let input = r.input ?? parseStrictJson(r.rawJson);
      if (r.name === 'explicit-undefined') input = { ...input, taskId: undefined };
      canonicalOf(input);
    }, undefined, r.name);
  }
});
test('Q-05 JavaScript 固有の意味が失われる入力も拒否される（疎な配列・Map・Date・シンボル・BigInt・関数・プロトタイプ汚染 ほか）', () => {
  const sparse = []; sparse[2] = 'x';
  const cases = {
    'sparse-links': { ...base, links: sparse }, 'links-extra-prop': { ...base, links: Object.assign([], { extra: 1 }) },
    'git-map': { ...base, git: new Map([['repo', 'x']]) }, 'git-array': { ...base, git: [] }, 'git-date': { ...base, git: { repo: new Date(0) } },
    'proto-key': { ...base, git: JSON.parse('{"__proto__": {"repo": "x"}}') }, 'symbol': { ...base, taskId: Symbol('x') }, 'function': { ...base, taskId: () => 1 },
    'bigint': { ...base, revNo: 1n }, 'nan': { ...base, revNo: NaN }, 'infinity': { ...base, revNo: Infinity }, 'non-string-title': { ...base, title: 123 },
    'class-instance': { ...base, git: new (class G { repo = 'x'; })() }, 'null-proto-array-like': { ...base, links: { length: 0 } },
  };
  for (const [n, rev] of Object.entries(cases)) assert.throws(() => canonicalOf(rev), RejectedInput, n);
});
test('Q-05 厳密 JSON パーサ: 重複キー（\\u エスケープ後）・末尾データ・不正構文を拒否し、正常な入力は読める', () => {
  assert.throws(() => parseStrictJson('{"a":1,"a":2}'), /duplicate key/);
  assert.throws(() => parseStrictJson('{"revNo":1,"rev\\u004eo":2}'), /duplicate key/);
  assert.throws(() => parseStrictJson('{"a":1} x'), /trailing/);
  assert.throws(() => parseStrictJson('{"a":}'));
  assert.deepEqual(parseStrictJson('{"a":[1,{"b":null}],"c":"日本語"}'), { a: [1, { b: null }], c: '日本語' });
});

const ev = (id, kind, seq, extra = {}) => ({ id, docId: 'd', revNo: 1, kind, createdSeq: seq, createdAt: '2026-01-01T00:00:00Z', ...extra });
test('Q-03 承認: 時計が逆転していても createdSeq と参照関係だけで決まる', () => {
  const events = [ev('a1', 'approve', 1, { createdAt: '2030-01-01T00:00:00Z' }), ev('r1', 'revoke', 2, { revokesApprovalId: 'a1', createdAt: '2000-01-01T00:00:00Z' })];
  assert.equal(foldApprovals(events).status, 'none');
  assert.equal(foldApprovals([...events].reverse()).status, 'none'); // 配列順に依存しない
  assert.deepEqual(foldApprovals(events).problems, []);
});
test('Q-03 承認: 再承認・二重承認・二重取り消し・不正参照・他の版への取り消し', () => {
  const base = [ev('a1', 'approve', 1), ev('r1', 'revoke', 2, { revokesApprovalId: 'a1' })];
  const re = foldApprovals([...base, ev('a2', 'approve', 3)]);
  assert.equal(re.status, 'approved'); assert.equal(re.activeApprovalId, 'a2'); assert.deepEqual(re.problems, []);
  assert.equal(foldApprovals([ev('a1', 'approve', 1), ev('a2', 'approve', 2)]).problems[0].code, 'double_approve');
  assert.equal(foldApprovals([...base, ev('r2', 'revoke', 3, { revokesApprovalId: 'a1' })]).problems[0].code, 'double_revoke');
  assert.equal(foldApprovals([ev('r9', 'revoke', 1, { revokesApprovalId: 'zzz' })]).problems[0].code, 'revoke_unknown_ref');
  assert.equal(foldApprovals([ev('a1', 'approve', 1), ev('r1', 'revoke', 2, { revokesApprovalId: 'a1', revNo: 2 })]).problems[0].code, 'revoke_other_revision');
  assert.equal(foldApprovals([ev('r1', 'revoke', 1, { revokesApprovalId: 'a1' }), ev('a1', 'approve', 2)]).problems[0].code, 'revoke_unknown_ref'); // 取り消しが承認より前
  assert.equal(foldApprovals([ev('a1', 'approve', 1), ev('a2', 'approve', 1)]).problems[0].code, 'duplicate_seq');
});
test('Q-03 承認: 書き込み前検査（二重承認・無効な取り消しを追加させない）', () => {
  assert.equal(checkAppend([ev('a1', 'approve', 1)], ev('a2', 'approve', 2)).ok, false);
  assert.equal(checkAppend([ev('a1', 'approve', 1)], ev('r1', 'revoke', 2, { revokesApprovalId: 'a1' })).ok, true);
  assert.equal(checkAppend([ev('a1', 'approve', 1), ev('r1', 'revoke', 2, { revokesApprovalId: 'a1' })], ev('r2', 'revoke', 3, { revokesApprovalId: 'a1' })).ok, false);
});

const P = (id, name) => ({ id, name });
test('#5 三者比較（共通祖先）: 一方のみ変更は適用、双方変更・削除対編集・参照される削除は conflict', () => {
  const base = { projects: [P('1', 'a'), P('2', 'b'), P('3', 'c'), P('4', 'd')] };
  const oldNow = { projects: [P('1', 'a2'), P('2', 'b'), P('3', 'c-old'), P('5', 'e')] }; // 1 変更、4 削除、3 変更、5 追加
  const newNow = { projects: [P('1', 'a'), P('2', 'b-new'), P('3', 'c-new'), P('4', 'd')] };
  const r = mergeCommonAncestor(base, oldNow, newNow, { projects: new Set(['4']) }, ['projects']);
  const by = () => Object.fromEntries([...r.applied.projects.map((x) => [x.id, x.outcome]), ...r.conflicts.map((x) => [x.id, x.outcome + ':' + x.reason])]);
  assert.equal(by()['1'], 'apply_old');
  assert.equal(by()['3'], 'conflict:both_changed');
  assert.equal(by()['4'], 'conflict:old_deleted_but_referenced');
  assert.equal(by()['5'], 'apply_old'); // 旧側だけの追加
  assert.equal(by()['2'], undefined); // 新側だけの変更は何もしない（keep_new）
});
test('#5 三者比較（異なる基準）: 旧側・新側がそれぞれの基準と比べて判定される', () => {
  const baseOld = { projects: [P('1', 'a')] }, baseNew = { projects: [P('1', 'a-migrated')] }; // 移行時の整形などで基準が異なる
  const same = mergeDivergentBases(baseOld, baseNew, { projects: [P('1', 'a')] }, { projects: [P('1', 'a-migrated')] }, {}, ['projects']);
  assert.equal(same.conflicts.length, 0); assert.equal(same.unchanged, 1); // 共通祖先方式なら誤って conflict になる入力
  const wrong = mergeCommonAncestor(baseOld, { projects: [P('1', 'a')] }, { projects: [P('1', 'a-migrated')] }, {}, ['projects']);
  assert.equal(wrong.unchanged, 0); // 共通祖先方式では「新側が変更した」と判定される（方式の違いを固定）
  const edit = mergeDivergentBases(baseOld, baseNew, { projects: [P('1', 'a-edited')] }, { projects: [P('1', 'a-migrated')] }, {}, ['projects']);
  assert.equal(edit.applied.projects[0].outcome, 'apply_old');
});

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m }; };
test('#2 M2: 旧控えあり／なしで設置・再設置・解除。自分の印を元の値として退避しない', () => {
  for (const orig of [null, '{"schemaVersion":2,"revision":1,"projects":[],"agents":[],"tasks":[],"workSessions":[]}']) {
    const ls = mem(); if (orig !== null) ls.setItem(PREV, orig);
    assert.equal(placeMark(ls, 'M1').status, 'placed');
    assert.equal(placeMark(ls, 'M1').status, 'already_placed'); // S4 のやり直し
    assert.ok(isMark(ls.getItem(PREV)));
    assert.equal(removeMark(ls, 'M1').status, 'removed');
    assert.equal(ls.getItem(PREV), orig); // 元の値（無ければ無し）へ戻る
  }
});
test('#2 M2: 他者の印・未知の新しい控えは拒否、元の値の退避に失敗したら置かない、印が無ければ解除は不要', () => {
  const ls = mem(); placeMark(ls, 'M1');
  assert.equal(placeMark(ls, 'M2').code, 'foreign_mark');
  assert.equal(removeMark(ls, 'M2').code, 'foreign_mark');
  const ls2 = mem(); ls2.setItem(PREV, '{"schemaVersion":9}');
  assert.equal(placeMark(ls2, 'M1').code, 'unknown_newer_prev');
  const ls3 = mem(); ls3.setItem(PREV, 'raw'); const set = ls3.setItem; ls3.setItem = (k, v) => { if (k.startsWith('adc:v2:prev-original')) throw new Error('quota'); set(k, v); };
  assert.throws(() => placeMark(ls3, 'M1')); assert.equal(ls3.getItem(PREV), 'raw'); // 印は置かれない
  assert.equal(removeMark(mem(), 'M1').status, 'no_mark');
});
