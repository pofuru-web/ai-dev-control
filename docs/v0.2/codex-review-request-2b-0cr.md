# Codex 独立レビュー依頼 — Phase 2B-0CR（保存基盤の追加技術試作）

対象: ブランチ `feature/phase2b-0c-storage-validation`（基点 `0ee323e`）。**読み取り専用**でレビューし、ファイルを変更しない。合成データ以外を外部へ送らない。同一組織内のサブエージェントのレビューとは別の、相互独立レビューである。

## 前提
- 結果: [phase-2b0c-results.md](phase-2b0c-results.md)（Gate 1〜3、14 項目、方式 C の制約、設計と実装の差、残存リスク）。測定 JSON: `tools/prototype/phase-2b0/results/chromium-2b0c.json`、修正前の再現: `results/pre-fix/`。
- 承認記録: [approvals/phase-2b-0c-approval-record.md](approvals/phase-2b-0c-approval-record.md)。**2B-0R の Codex 原文は未取得**。原文があれば B0R-01〜09 と突き合わせ、本書の対応表（[phase-2b0c-results.md](phase-2b0c-results.md) 2 章）に漏れがないか確認してほしい。
- 保存方式の採用・本実装は未承認。本レビューは採否を決めるものではない。

## 重点観点
1. **Gate 判定の過大評価**がないか。特に GT1a（順序制御が実際に待機中の期限切れを作っているか）、GT1b（並行性が実際に重なっているか）、GT3a（クォータ上書きが本当に作用しているか。`estimate()` が反映しない点）、GT3b（予算直下・直上の選び方）。
2. **試験が正しい理由で成功/失敗しているか**（GT2b の拒否コード、GT2d の旧版パーサとの判定一致、GT2f の世代の試験）。
3. `lib/store.mjs` の `guard`（時刻の評価位置、失効フラグの回収が副作用として安全か）、`deleteDocFull`（被参照・墓標・下書き終了）、操作 ID の指紋（再試行・競合・世代）。
4. `lib/backup.mjs` の `applyRestore`（確認項目の必須化、署名・取消、採番の高水位統合）、`restoreIntoFresh`（作成権・所有権・後処理が他者の領域を消さないか）、`validateBackupBytes`（復号前の予算判定）、`exportBackup` の予算・取消。
5. `lib/migrate.mjs`（旧版の実パーサ呼び出し、許可項目の射影、旧スキーマの扱い）と、`run.mjs` の旧版パーサ変換が**旧版の保存領域に触れていない**こと。
6. 未検証・未実施・対象外の明示に漏れ・誇張がないか（14 項目と Gate の分離、前工程の合格の引き継ぎ禁止）。禁止事項（R-b の旧版適用、M2、特権操作、依存追加）に抵触していないか。
7. 前工程 G2 の相違の記録と、置換（GT2e）の検証範囲の限定が正確か。

## 実行方法
[README](../../tools/prototype/phase-2b0/README.md)。`node --test tools/prototype/phase-2b0/tests/pure.test.mjs` と `PW_CHROMIUM_PATH=… node tools/prototype/phase-2b0/run.mjs`（Chromium。`npm run build` で `dist`（v0.1）が必要）。

## 出力形式
指摘ごとに ID・重大度（High/Medium/Low）・ファイルと行・再現手順または根拠・推奨対応。原文はそのまま保存できる形で。
