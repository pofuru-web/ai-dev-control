# Codex 相互独立レビュー依頼: Phase 2B-0ER

対象: Phase 2B-0E（2 つの Codex 独立レビューへの対応。保存基盤の契約修正）。実装担当（Claude Code）の自己レビュー・サブエージェントレビューに依存せず、反証を自分で作ること。

## 対象
- `pofuru-web/ai-dev-control`、ブランチ `feature/phase2b-0e-storage-contracts`（終了コミットは最終報告）。基点: `b0101ec2918eacaaa0e711579925396dd25b1a72`（2B-0D 終了 HEAD）。
- 試作: `tools/prototype/phase-2b0/`（`lib/store.mjs`・`backup.mjs`・`isolated.mjs`、`gate.mjs`、`run.mjs`、`tests-2b0e.mjs`）。設計: `docs/v0.2/storage-invariants.md`（§6 再送、§7 取消境界、§8 参照規則）。結果: `docs/v0.2/phase-2b0e-results.md`。対応表: `docs/v0.2/reviews/phase-2b-0e-codex-reviews-response.md`。

## 重点
1. DR2-H01: 取消の境界。トランザクション内に外部の非同期待機が残っていないか（フック以外の経路を含む）。`committed_before_completion` の検出が漏れる経路。取消成立時の全ストア不変、コミット結果＝API 戻り値。
2. 公開直前の取消（DR2-M01）。公開トランザクションと取消・回収の競合。
3. S-01 の解釈（原文未取得）が適切か。再送の順序（guard→照合→対象存在）と `opResult`。
4. 下書き基底版・履歴参照規則（`storage-invariants.md` §8）が過剰または不足していないか。完全削除後の履歴の扱い。
5. 回収・削除の期限付き `blocked` が、安全性（後継を消さない）を損なわないか。
6. 試験の妥当性: 空振り、コメントで潰れたコード、固定待機、Gate 条件と試験 ID の対応。

## 再現手順
```bash
npm ci
PW_CHROMIUM_PATH=/path/to/chromium node tools/prototype/phase-2b0/run.mjs   # 全件。結果は results/chromium-2b0e.json
node tools/prototype/phase-2b0/gate.mjs                                      # 採用 Gate（未達なら終了コード 5）
```
修正前の比較: `git worktree add --detach /tmp/prefix b0101ec…` に `run.mjs`・`gate.mjs`・`tests-*.mjs`・`page/index.html` を複写して EH 系を実行（結果の要約: `results/pre-fix/2b0e-before-fix.json`）。

## 自己申告の制約
- 合成データ・Chromium のみ。Firefox・WebKit・Safari・実 ENOSPC・電源断・ブラウザ強制終了は未実施。
- 2 つ目のレビュー原本・2B-0E 承認済み指示書・S-01 原文・共通開発ルール原本は未取得。
- 低水準 `store.run` は試作で公開。被参照版の完全削除は拒否に倒したまま。

## 統合指示書で追加した重点（2B-0ER 相互独立レビューの観点）

1. `lib/catalog.mjs` と `lib/isolated.mjs`: 世代分離。後継を消し得る経路、blocked の扱い、`sweepGarbage` の安全性。
2. 入力凍結（`freezeInput`）: 最初の `await` の前に漏れのある公開 API がないか。
3. 容量契約: `recordLineBytes` と出力・検証・復元の上限が一致しているか。保存できて復元できない経路。
4. 予算: `measurement` 以外で上限を超えられる経路がないか。旧版取り込み・互換出力の上限。
5. 試験の質: `tests-pbt.mjs` のモデルが実装と独立か、`tests-2b0f.mjs` の ST1・EC01r、固定待機の残り（[`storage-contracts.md`](./storage-contracts.md) §7）。
6. 修正前後の比較: `results/pre-fix/2b0e-integrated-before-fix.json`（Codex 原票の再現条件は未取得）。
