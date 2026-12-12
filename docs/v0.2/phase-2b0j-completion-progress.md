# Phase 2B-0J 追加完了作業 進捗（セッション移行用）

追加作業開始基点 `2146f4c263915bec0df3fe17d965c9b6cece2dbe`。指示書: `phase-2b0j-completion-instructions.md`、開始指示（逐語）: `approvals/phase-2b-0j-completion-start-instruction.md`。ブランチ `feature/phase2b-0j-restore-invariant-closure`。

| AC | 内容 | 状態 | メモ |
|---|---|---|---|
| AC-01 | 逐語原本・承認原文の保存 | 完了 | `phase-2b0j-instructions-verbatim.md`（SHA-256 `cfe656f0…0884`）、`approvals/phase-2b-0j-additional-approval-record.md`（13 項目照合済み） |
| AC-02 | 48 項目・32 問・J-G の原文再評価 | 未着手 | |
| AC-03 | 最終ソースの品質試験 | 未着手 | AC-05 でソース変更が出たら全再実行 |
| AC-04 | 478 バイトの暫定表記 | 未着手 | |
| AC-05 | 正常な旧形式の不必要な拒否の調査 | 未着手 | |
| AC-06 | 479 以上の整理 | 未着手 | |
| AC-07 | 採番キー契約の表記・確認表 | 未着手 | |
| AC-08 | 証跡・ZIP 補完・ピークメモリ | 未着手 | |
| AC-09 | Codex 依頼書更新 | 未着手 | |

停止条件: 追加完了報告後に停止。Phase 2B-0JR・正式採用・試作終了・Phase 2B-1 は開始しない。

## 更新（作業中）
- AC-01 完了（コミット 9c9e04d）。
- AC-05 調査で**同種の不具合を発見**: 対象を失ったタグなしの旧世代の操作結果（epoch < header.epoch だが復元先の世代以上）を含むバックアップは、`restoreIntoFresh` が成功を返した後に公開 DB の検証が `opresult_target_missing` で失敗した（現地復元は最終検査が拒否）。隔離復元にも最終保存状態の検査を追加（公開前・読み戻したデータに対して）。試験 JE01・JC02 を追加。ソース変更あり（lib/backup.mjs、tests-2b0k.mjs、gate.mjs、コメント）。
- ソース変更後の最終試験バッテリーを `/tmp/j4.sh` で実行中（全体・PBT 追加・回帰・修正前 JE01/JC02・build・Vitest・Playwright）。結果は `results/*-2b0j-ac.json`。登録は 149（143 pass 想定・NA 6）。
- 未完: AC-02 再評価、AC-06、AC-07 対応表、AC-08（ピークメモリ・ZIP）、AC-09、最終報告。
