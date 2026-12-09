# Phase 2B-0GR 独立再レビュー依頼書

新規セッション・実装担当と異なる AI を推奨。実装担当は独立レビューを完了したものとして扱わない。

## 渡す資料
指示書要点 `phase-2b0g-instructions.md`・承認記録 `approvals/phase-2b-0g-approval-record.md`・修正前の再現 `tools/prototype/phase-2b0/results/pre-fix/2b0g-before-fix.json`（比較 `2b0g-after-fix-compare.json`）・結果 `results/chromium-2b0g.json`・`phase-2b0g-results.md`・API 対応表 `storage-api-invariant-matrix.md`・各契約書・`reviews/phase-2b-0g-review-response.md`・証跡 `results/provenance-2b0g.json`・終了コミット SHA（最終報告に記載）。

## 重点確認事項
1. FR-H01: 公開 export（特に未保護の openPhysical・deleteDb）経由で内部名の DB を作る・消す経路がないか。内部名判定（UUID 形末尾）の妥当性と既存名との衝突。
2. FR-H02: 世代つきでない任意文字列 ID の限界（結果がどこにも無い旧操作は区別できない）が許容か。header.epoch（任意項目）追加は互換仕様変更に当たるか（承認要否）。retired 履歴の肥大と容量。
3. 保存値契約: -0・安全整数超の拒否が既存データ・旧版取り込みに影響しないか。importV01 の参照検査が旧版パーサ依存である点。
4. F4/F1 の規則: 同値拒否・予約領域の枯渇時の運用。GC01/GRC01 が測定モードで予約領域状態を作っている点は妥当か。
5. 試験の実質性: 期待値を変更した DH01b・DM04・EH03・EH04a・EC04・GT2c が仕様上正当か（弱体化でないか）。PB3 の網羅。
6. F6 の方式選択（拒否・互換保持・変換）の評価（承認事項）。
