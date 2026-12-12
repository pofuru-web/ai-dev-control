# Phase 2B-0J 追加完了作業 結果（AC-01〜AC-09）

追加作業開始基点 `2146f4c263915bec0df3fe17d965c9b6cece2dbe`。測定対象ソース SHA-256 `b59527d81f3ad52491c90315322e866829dda3cc9baf97166bb5d071455e1507`（全実行で一致。`results/provenance-2b0j.json`）。**Codex 独立レビューは未実施・Phase 2B-0JR は未開始。**

| AC | 内容 | 結果 |
|---|---|---|
| AC-01 | 逐語原本・承認原文の保存 | 完了。`phase-2b0j-instructions-verbatim.md`（SHA-256 `cfe656f0…0884`）、`approvals/phase-2b-0j-additional-approval-record.md`（13 項目。`phase-2b0j-completion-instructions.md` §2 と項目単位で一致）、`approvals/phase-2b-0j-completion-start-instruction.md`。既存の承認記録（原指示書 §2）は逐語原本 §2 に含まれることを確認。承認提案・書き起こしを承認原文として扱っていない |
| AC-02 | 48 項目・32 問・J-G の原文再評価 | 完了。`phase-2b0j-evaluation-tables.md`・`phase-2b0j-results.md` §2。差分は `reviews/phase-2b-0j-completion-review-response.md` §1。I-G09/I-G10 は逐語原本に定義がなく原文照合は不能（unverified）、技術評価は別に評価 |
| AC-03 | 最終ソースの品質試験 | 完了。全体 143 pass／登録 149、PBT 追加・回帰 各 6/6、build 0、Vitest 240、Playwright 51、純ロジック 12、tsc 0、eslint 0、diff check 0 |
| AC-04 | 478 の暫定表記 | 完了。コード注釈・試験名・契約書・互換性文書を「暫定的な実装状態（正式な互換性上限ではない）」に統一。挙動・期待値は不変 |
| AC-05 | 正常な旧形式の不必要な拒否の調査 | 完了。(c) 正常なのに拒否 は無し。**隔離復元の同種の穴を 1 件発見・修正**（公開前の最終検査）。試験 JE01。分類表は `reviews/phase-2b-0j-completion-review-response.md` §2 |
| AC-06 | 479 以上の整理 | 完了（決定・実装変更なし）。`storage-legacy-document-id-compatibility.md` §3〜4（案 1〜4、家主判断と Codex 評価の論点を分離） |
| AC-07 | 採番キー契約の表記・確認表 | 完了。状態を「条件付き承認・独立確認待ち」に。観点と試験の対応表（§6）。不足を補う試験 JC02（採番値の枯渇はキー長と別） |
| AC-08 | 証跡・ZIP・ピークメモリ | 完了。証跡 JSON 更新、`performance-2b0j-ac.json`（ピークメモリは RSS 合計の粗い参考値）、ZIP・MANIFEST 再作成 |
| AC-09 | Codex 依頼書の更新 | 完了（依頼書のみ） |

## 発見事項: 隔離復元の最終保存状態の検査漏れ（AC-05）
- 入力: ファイルの世代が 9、タグなしの操作結果（世代 6、対象文書なし）を含むバックアップ（ファイル検証は受理）。
- 修正前: 隔離復元は成功を返し、公開された DB（世代 2）の検証が `opresult_target_missing` で失敗、その出力の検証も失敗（現地復元は最終検査で拒否されていた）。
- 修正後: 隔離復元も `final_state_invalid` で全体拒否（隔離 DB は回収。現在のどの DB も不変）。世代が 7 以上の DB への現地復元は受理される（一律拒否ではない）。
- 既知の残件（B 類・家主判断）: その DB の出力を隔離復元すると拒否される。解消は世代の契約の変更か行の書換えを伴うため実施していない。

## ピークメモリ（参考）
HM01（1・4・14MiB の 3 段階）全体の Chromium 全プロセス RSS 合計の最大値（100ms 採取）: 修正前 1,274,260 KiB、修正後 1,363,904 KiB。粗い参考値で、正式採用 Gate にしない。残存リスク: 実ブラウザ・低メモリ環境での実測は未実施。

## 未入手・未確認
Codex 2B-0IR 原票 zip（`/workspace` が存在しない。再確認済み）、I-G09/I-G10 原文、S-01〜S-03。修正前再現は独立再作成であり Codex 原再現ではない。
