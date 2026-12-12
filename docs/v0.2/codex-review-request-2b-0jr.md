# Codex 独立限定再レビュー依頼書（Phase 2B-0JR）

**この文書は依頼書のみ。Phase 2B-0JR は未開始。Codex 独立レビューは未実施。**（追加完了作業 AC-09 で更新。家主の追加承認 2026-12-11 を反映。）

対象: Phase 2B-0J の成果（ブランチ `feature/phase2b-0j-restore-invariant-closure`）。最終 HEAD・測定対象ソースのハッシュは最終報告と `tools/prototype/phase-2b0/results/provenance-2b0j.json` に記載する。
比較基点: `2aefdcff13fc99ff5cfa5752abe1f7c50af34f06`（Phase 2B-0I 完了。2B-0IR の対象）。基準 main `d91e09776533605980c3feaa3da0bc85849ad3f7`（未変更）。

## 前提と位置づけ
- レビュー担当は原則 Codex、新規セッション。実装担当の内部レビュー（読み取り専用サブエージェント A・B と主担当 C）は独立レビューではない。
- 読み取り専用（commit・push・修正・PR・tag・release・main 変更をしない）。出力はリポジトリ外。
- 範囲は IR-H01・IR-H02・IR-M01・IR-M02 の修正と、その同種の穴に限る。新機能・新しい採用条件は要求しない。
- 正式採用・技術試作終了・Phase 2B-1・M2・本番公開の判断は含まない（家主・開発管理の判断）。
- 2B-0IR の原票（`phase-2b0ir-independent-review.zip`）は本環境で入手できなかった。本フェーズの再現は**独立に再作成したもの**で、Codex の原再現ではない。原票との突き合わせを求める。


## 家主承認の区分（追加完了承認 2026-12-11。原文は `approvals/phase-2b-0j-additional-approval-record.md`）

Codex に**委ねる確認**:
1. IR-H01・IR-H02 の修正の技術的な最終確認（現地復元と、追加完了作業で最終検査を加えた隔離復元）。
2. 採番キー `'docSeq:'`+元 ID（元 ID＋固定 7 バイト）の個別契約の独立確認（有界性・衝突防止・容量・往復安全性）。承認は条件付きで、確認の観点と現行試験の対応は `storage-counter-key-contract-proposal.md` §6。
3. タグなし下書き・タグなし opResult の拒否が「安全に整合できない場合」に限られているか（正常な旧形式を一律拒否していないか）。分類表は `reviews/phase-2b-0j-completion-review-response.md` と試験 JE01。
4. 479 バイト以上の正当な既存文書 ID の互換範囲と対応案（`storage-legacy-document-id-compatibility.md` §3〜4）の独立評価。
5. 478 バイトが**暫定的な実装状態**（正式な互換性上限ではない）であることを前提にした、同種の穴の確認。
6. 追加完了作業で見つけた**隔離復元の穴**（修正済み）の確認と、既知の残件（対象を失ったタグなし旧世代操作結果を含む DB の出力は隔離復元で全体拒否される）の評価。

Codex に判断を求めない事項: 正式採用、技術試作の終了、Phase 2B-1、M2、履歴削除機能の設計。512 バイト条件の最終成立は**宣言しない**（確認結果の報告のみ求める）。新規文書 ID 256 バイト・16MiB・128MiB 予算・方式 C は維持。

## 読む順序
1. `approvals/phase-2b-0j-approval-record.md`・`approvals/phase-2b-0j-additional-approval-record.md`（承認原文・逐語）、`phase-2b0j-instructions-verbatim.md`（指示書の逐語原本）、`phase-2b0j-instructions.md`（書き起こし・履歴）、`phase-2b0j-completion-instructions.md`。
2. `reviews/phase-2b-0j-review-response.md`、`reviews/phase-2b-0j-completion-review-response.md`、`phase-2b0j-results.md`、`phase-2b0j-completion-results.md`、`phase-2b0j-evaluation-tables.md`（原文対応）。
3. `storage-restore-invariant-matrix.md`、`storage-counter-key-contract-proposal.md`、`storage-legacy-document-id-compatibility.md`、各契約書の「Phase 2B-0J 更新」節。
4. 実装: `tools/prototype/phase-2b0/lib/backup.mjs`（`finalStateProblem`・`applyRestore`）、`lib/store.mjs`（`MAX_LEGACY_DOC_ID_BYTES`・`createDoc` の採番行）、試験 `tests-2b0k.mjs`（新規）・`tests-2b0j.mjs`（IB01 期待値変更）・`tests-2b0e.mjs`（EH07 のポート）。
5. 証跡: `results/*-2b0j.json`、`results/pre-fix/2b0j-*.json`。

## 重点確認事項（§49 の 15 項目に対応）
1. IR-H01: 現行 DB の終了記録とバックアップのタグなし下書きの衝突以外に、「復元成功後に検証失敗」を作る入力（別の履歴・opResults・リンク・版の組合せ）が残っていないか。
2. 保守的拒否の妥当性: 受理時検査（header.epoch 基準）と最終検査（新 epoch 基準）の差で、正当な復元を過剰に拒否していないか（残件 B 類）。
3. IR-H02: 最終保存状態の行長検査が、統合・生成・保持の全行（全 14 ストア）で出力と同じ判定（UTF-8・エスケープ）か。`lineTooLarge` の近似（長さ ×3 の早期判定）に抜けがないか。
4. 総量検査を全件再読み込みより先に行う順序が、拒否の原子性（現在の DB の不変）を損なわないか。ピークメモリ（14MiB 試料で未測定）の見積り。
5. 採番行: `createDoc` の `osz` 化で、行長超過時に書き込み前に拒否され DB が不変か。他に未検査の書き込み（`os()`）が残っていないか。
6. 採番キー契約案（提案のみ・成立宣言なし）の妥当性。607 バイトを上限として採用していない点。固定 +7 バイトで反復復元しても伸びない点、別キーとの衝突がない点。
7. 既存文書 ID: 261〜478 バイトの受理（478 = 512 − 34）が、リンク ID・承認・改訂・削除拒否・往復で破綻しないか。分類 A/B/C/D（`storage-legacy-document-id-compatibility.md`）が長さだけでなく履歴と整合しているか。
8. 479 バイト以上の保留（全体拒否・全ストア不変）。512 バイト条件を緩める案と受理しない案のどちらが妥当か（家主判断事項。独立見解を求める）。
9. 512 バイト条件の最終成立は未宣言。内部生成 ID の理論最大と実測の突き合わせ（`storage-id-contract.md`）。
10. 世代・dbId 契約（現地復元は dbId 維持・epoch+1、隔離復元は新 dbId）が維持されているか。
11. 現地復元・隔離復元の往復と、拒否後の現 DB の継続利用。
12. 16MiB／128MiB／方式 C／M2 保留の維持。数値契約が緩和されていないこと。
13. 期待値変更（IB01、EH07 のポート）の根拠と、試験を弱めていないこと。PB6 は独立モデルではない（実装の検証関数を使用）点の評価。
14. 試験・証跡・ZIP・ソースハッシュの整合（既存 141 件＋追加 6 件、既存試験を削除・無効化していない）。
15. I-G09・I-G10 の原文が未入手である点の扱い（原文確認と技術評価の分離）。

## 求める出力
指摘は Critical／High／Medium／Low、再現手順、該当ファイル・行、推奨対応、承認済み契約との関係を付す。独立確認できなかった項目は「未確認」と明記する。
