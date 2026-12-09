# Phase 2B-0FR 独立レビュー依頼（Codex 等による相互独立レビュー）

対象: ブランチ `feature/phase2b-0f-storage-finalization`（基点 `30fdf45ff2d92e3c298c0367bdb2ae6863a95c48`）。範囲は `tools/prototype/phase-2b0/` と `docs/v0.2/`。製品 src は変更していない。
作業者は実装と自己評価を同一セッションで行った。内部レビューは読み取り専用のサブエージェント（同じ AI 製品）で、**異なる AI 製品による相互独立レビューではない**。

## 重点確認事項

1. **容量契約の完全性（最優先）**: データを増やす全経路に総量検査があるか（`store.mjs` の `overCapacity`・`W()`、`migrate.mjs`、`backup.mjs`）。「公開 API で保存できた状態は必ず既定予算で往復できる」を反証できる操作列がないか（in place 復元の管理イベント、予約 256KiB の消費、JSON エスケープ、多数の小レコード、非ポータブルストアの扱い）。
2. **総量上限 16MiB の根拠**（[`storage-capacity-contract.md`](./storage-capacity-contract.md)）: 係数 6・3 の妥当性、安全余裕 約 25%、書き込みごとの O(総量) 計算（多数の小レコードで約 0.9 秒）が設計上許容できるか。
3. **予算の統一**: `exportBackup`・`validateBackup`・`validateBackupBytes`・`parseV01`・`importV01`・`buildCompatFile` の未指定・不正値・処理前のメモリ保護。`backup.measurement`・`store.testOnly` の分離。
4. **世代管理**: 退役の印（`names` の `physical:null`）、`openDb` の作成後再確認、`reclaimStale` の観測世代固定、`released_orphan` の回復条件（作成が遅いだけの所有者を誤って切り離さないか）。
5. **試験の信頼性**: `tests-2b0g.mjs`（FC01〜FC08）が名前どおりの境界を試しているか。`tests-pbt.mjs` の参照モデルと実装の独立性（PB2 の独立検査、新規操作 k19〜k21、回帰シード 1008/1011/1012 の原因判断、PB1 の `keyOf` 比較）。固定待機の残り（EH01b など）。
6. **既存試験の扱い**: 弱体化・削除がないこと。変更した期待値（`reclaimStale` の物理名引数、規模測定試験の測定モード）が仕様追随として妥当か。
7. **修正前後の比較**: `results/pre-fix/2b0f-before-fix.json` と `2b0f-after-fix-compare.json`（`compare-prefix.mjs`）。人工条件（墓標 80000 版・claim 直接呼び出し）の扱い。

## 確認の手順

```bash
node tools/prototype/phase-2b0/run.mjs --out=review-run.json
node tools/prototype/phase-2b0/gate.mjs
node tools/prototype/phase-2b0/compare-prefix.mjs . /tmp/after.json
```

## 未取得・未確認

第 2 Codex レビュー原票、承認済み 2B-0E 指示書の原本、S-01 の原文、2B-0DR 原票、共通開発ルールの原本、Phase 2B-0ER の Claude Code 代替レビュー原票（指示書の記載から作業。推測で原票を作っていない）。
