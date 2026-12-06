# Codex 独立レビュー依頼 — Phase 2B-0R（保存基盤の技術試作）

対象ブランチ: `feature/phase2b-0-storage-prototype`（基点 `06bbf62`）。読み取り専用でレビューし、**ファイルを変更しない**。外部サービスへ合成データ以外を送らない。

## 前提
- 試作は使い捨て（`tools/prototype/phase-2b0/`）。製品 `src`・依存は未変更。結果は[報告](phase-2b0-results.md)、Q-01〜Q-07 は[対応表](phase-2a-4r-response.md)（Phase 2A-4R の原文は未取得。**原文があれば先に突き合わせてほしい**）。
- AI の自己判定・サブエージェントの内部レビューは、独立レビューの代わりにならない。

## 重点観点
1. 「合格」の判定が計画の合格条件を満たしているか（特に #2・#6・#7・#9・#11・#12）。過大評価はないか。
2. 試験の盲点: 常に pass するように書かれた試験、検査が原因ではない理由で拒否している試験（`B1` の拒否理由の確認は結果 JSON の `detail`）。
3. `lib/store.mjs` の不変条件: トランザクション内の await が IDB 要求のみか、検査と書き込みの原子性、`managedRevision`・`epoch`・`changeSeq`・`draftSeq` の更新漏れ、`deleteDocFull` の墓標・下書き終了。
4. `lib/backup.mjs`: 検証順序（書き込み前に全検査）、ダイジェストの範囲、リース・fencing、`applyRestore` の変更番号の扱い、`sizePass` の推定誤差。
5. `lib/canonical.mjs`/`approval.mjs`: 仕様 `approval-and-hash-spec.md` との差異、時刻を判定に使っていないか。
6. 実 v0.1 に対する試験（`V1〜V4`, `G1`, `G2`）が旧データに触れていないか（新規の合成領域のみ）。
7. 未検証・未実施の明示に漏れ・誇張がないか。

## 実行方法
[README](../../tools/prototype/phase-2b0/README.md) のとおり。`node --test tools/prototype/phase-2b0/tests/pure.test.mjs` と `run.mjs`（Chromium、`PW_CHROMIUM_PATH`）。

## 出力形式
指摘ごとに ID・重大度（High/Medium/Low）・該当ファイルと行・再現手順または根拠・推奨対応。原文はそのまま保存できる形で。
