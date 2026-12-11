# Codex 独立再レビュー依頼書（Phase 2B-0IR）

対象: Phase 2B-0I の成果（ブランチ `feature/phase2b-0i-storage-boundary-finalization`）。最終 HEAD・測定対象ソースのハッシュは、最終報告（および `tools/prototype/phase-2b0/results/provenance-2b0i.json`）に記載する。
比較基点: `2eead15a654e32c557aa4956d85ac4fc4475b424`（Phase 2B-0H 追加完了。Phase 2B-0HR の追加技術レビュー対象）。過去基点 `faa25f5e5803bf97621e511ed11873cc6ca68be8`。基準 main `d91e09776533605980c3feaa3da0bc85849ad3f7`。

## 前提と位置づけ
- レビュー担当は原則 Codex、新規セッション。実装担当の内部レビュー（読み取り専用サブエージェント A・B と主担当による C）は独立レビューではない。
- 読み取り専用（対象リポジトリへの commit・push・修正・PR・tag・release・main 変更をしない）。出力はリポジトリ外。
- 実装担当の試験の追認ではなく、独立した異常入力・境界条件による反証を求める。承認済み安全性契約を超える新機能・新しい採用条件は要求しない。
- 正式採用・Phase 2B-1・M2・本番公開の判断は含まない（家主・開発管理の判断）。

## 読む順序
1. `docs/v0.2/approvals/phase-2b-0i-approval-record.md`（家主承認原文・逐語）、`docs/v0.2/phase-2b0i-instructions.md`（書き起こし。逐語原文は未保存）。
2. `docs/v0.2/reviews/phase-2b-0hr/`（前回の追加技術レビュー原票）と `docs/v0.2/reviews/phase-2b-0i-review-response.md`（指摘対応表・内部レビュー・期待値変更一覧）。
3. 契約: `storage-id-contract.md`・`storage-history-contract.md`・`storage-invalid-input-matrix.md`・`storage-safety-boundary.md`・`storage-operation-generation-contract.md`・`storage-api-invariant-matrix.md`・`storage-capacity-contract.md`。
4. 結果: `phase-2b0i-results.md`・`phase-2b0i-evaluation-tables.md`・`tools/prototype/phase-2b0/results/*-2b0i.json`・`results/pre-fix/`。
5. 実装: `tools/prototype/phase-2b0/lib/`（store.mjs・backup.mjs・catalog.mjs・migrate.mjs）と試験 `tests-2b0j.mjs`（新規）・`tests-2b0h.mjs`/`tests-2b0i.mjs`（既存。期待値変更あり）。

## 重点確認事項
1. I-H01・I-M01〜I-M06 と同種の欠陥が別入口・別項目に残っていないか（falsy 判定、型検査漏れ、検証の例外、派生 ID の長さ）。
2. 512 バイト条件: 文書 ID 256 バイト制限＋派生 ID の理論上の最大（storage-id-contract.md §2）が正しいか。旧形式のバックアップの内部生成 ID を過剰に拒否していないか。
3. 終了記録・下書き・履歴: 現地復元・隔離復元・反復復元で、終了済みの復活、旧操作の再実行、履歴の無断書換え・消失、操作不能な下書き、出力不能な状態が作れないか。
4. 世代: header.epoch・行の epoch・ID 内の世代による実行世代の枯渇・偽造。`future_generation` と、履歴判定（isHistoryId）の穴。
5. **header への出力元 `dbId`（任意項目）の追加**: 互換性・情報漏えい・判定回避の観点での妥当性（HB01 の旧期待値を変更した点。家主確認事項）。
6. DB 識別子の正規形（小文字のみ）と別表記。
7. 旧世代履歴の安全性検査（opResultShapeProblem）の過不足と、正当な履歴の過剰拒否。
8. 全書き込み入口の異常入力（V01〜V20）と拒否時の不変性。PB5 のモデルが実装の検査関数を流用していないか、検出力（PB5 を修正前に当てると失敗するか）。
9. 容量・処理予算・方式 C・M2 保留・採用 Gate の維持。既存 126 件の登録 ID が維持されているか。
10. 未取得・未実施: 逐語の指示書原文、A 系反証ハーネス、他ブラウザ・実機、複数タブ競合、長期保存。

## 実行方法（参考）
```bash
git clone <repo> && git checkout feature/phase2b-0i-storage-boundary-finalization
npm ci && npm run build
PW_CHROMIUM_PATH=/opt/pw-browsers/chromium node tools/prototype/phase-2b0/run.mjs                      # 全試験
ADC_PBT_SEEDS=7001,7002 PW_CHROMIUM_PATH=... node tools/prototype/phase-2b0/run.mjs PB5               # 独自シード
```
`dist`（build）が無いと V3・G1 が未検証になる。Playwright の既定ブラウザが無い環境では `PW_CHROMIUM_PATH` を指定する（新規ブラウザの導入はしない）。

## 収束判定への入力
判定 A（実装完了）・B（独立レビューへ引き継げる）・C（技術試作終了候補）は実装担当が根拠を整える。判定 D（正式採用）・E（Phase 2B-1）は実装担当が決めない。

## 追加完了作業による更新（2026-12-11）

- 対象: ブランチ `feature/phase2b-0i-storage-boundary-finalization`。**最終対象 HEAD は最終報告に記載**（本書は文書のみの追加を含むコミットで更新されるため）。測定対象ソース SHA-256 `15b0ef7860b925d4bf52f963d2790d00ec66581976e6af951591826acb7a7e99`（測定時 HEAD `a5b1a3c6ef73ccf30e6a2b17d81aff6ed43091d1`、未コミット 0）。追加完了作業基点 `181ecdd68bc1d45d31d471cf7a4bd1defa2c1efa`、当初基点 `2eead15a654e32c557aa4956d85ac4fc4475b424`。
- 追加の承認原文: `approvals/phase-2b-0i-completion-approval-record.md`（逐語）。追加完了指示書は書き起こし（`phase-2b0i-completion-instructions.md`）。
- 結果・54 項目・30 問＋12 問の回答: `phase-2b0i-completion-results.md`。
- 重点確認を依頼する点:
  1. **既存文書 ID の受理上限 260**（`MAX_LEGACY_DOC_ID_BYTES`）。過去の試作 faa25f5 の生成規則（`'doc_' + 操作 ID`、操作 ID ≤ 256）からの導出が正しいか。他に正当な既存 ID の過剰拒否が無いか（旧版 4 種以外の保存値・参照を含む）。
  2. **header.dbId**: 旧形式互換、ダイジェスト再計算の偽造に対する安全性、履歴判定（`isHistoryId`）。
  3. **現地復元で dbId を維持／隔離復元で新規発行**する設計（初回報告の表現を訂正した点）。
  4. 派生 ID 全種類の最大長（`storage-id-contract.md` §2.1）と **512 バイト条件の最終成立は Codex の判断**。
  5. 取り込んだ下書きの終了（PB4 のモデル変更を含む期待値変更 4 件＋IB01）が検査を弱めていないか。
  6. 終了記録保全と下書き復活防止、旧世代履歴の安全性検査、正常コミット後の往復。
- 既知の限界: IJ03 は修正前コードでも pass（判別力なし）。I-G09・I-G10 の定義原文と I-L07 の専用試験は未整備。指示書の逐語原本は未取得。
- 独立した異常入力・境界条件・反証試験の作成を求める（実装担当の試験の追認だけにしない）。
