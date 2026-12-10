# Codex レビュー依頼 2B-0HR（Phase 2B-0H）

対象: ブランチ `feature/phase2b-0h-storage-safety-boundary`（起点 `faa25f5`）。変更範囲は `docs/v0.2/` と `tools/prototype/phase-2b0/` のみ。
先に読む: `storage-safety-boundary.md`、`phase-2b0h-results.md`、`reviews/phase-2b-0h-review-response.md`。
重点: (1) 名前確保と低水準 API の境界（`lib/catalog.mjs`・`lib/physical.mjs`・`lib/isolated.mjs`）、(2) DB 固有の操作世代・下書きセッション（`lib/store.mjs`）、(3) 復元の保存後サイズ検査と派生行の行長検査（`lib/backup.mjs`・`osz`）、(4) 旧版長 ID の互換（`putEntity`・`importV01`）、(5) 試験期待値の変更が安全性を弱めていないか（結果書 §5）。
再現: `cd tools/prototype/phase-2b0 && node run.mjs`（Playwright Chromium）。修正前後: `compare-2b0h.mjs`。
未提供資料: 結果書 §9。本依頼は承認・採用の判断を求めるものではない。
