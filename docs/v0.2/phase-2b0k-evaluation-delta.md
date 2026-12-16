# Phase 2B-0K 評価差分（Codex 2B-0JR の評価からの変化）

> 実装側の技術的確認に基づく評価。独立確認ではない。判定: met / conditional_met / not_met / unverified / not_applicable。
> 基準は Codex 2B-0JR の評価（48 項目: 43 met・4 conditional〈項目 5・10・25・39〉・1 not_met〈項目 29〉。J-G01〜04・08・09 met、J-G05・06・10 conditional、J-G07 not_met）。32 問と J-G は 48 項目の集計に混ぜない。逐語原本は `phase-2b0j-instructions-verbatim.md`。入手できていない原本（I-G09・I-G10・S-01〜03）は推定せず、技術的確認を別記する。

## 1. 完了チェックリスト 48 項目の変化

| # | 項目 | Codex 2B-0JR | 2B-0K 実装側評価 | 根拠 |
|---|---|---|---|---|
| 5 | 既存作業を保護した | conditional | conditional_met（変更なし） | 2B-0K で新ブランチ（基点 a8a364b）。force push・main 変更なし。2B-0JR 原票は無加工で保全。独立確認待ち |
| 10 | 操作履歴を保全した | conditional | **conditional_met**（技術確認は完了・独立確認待ち） | 履歴の行を書き換えず保全（KA02「履歴の行は不変」）。対象を失った旧世代の履歴も削除・`retired` 付与なしで受理。拒否時は全ストア不変（KA02・KA04）。Codex の独立確認までは conditional_met とする |
| 25 | 261 バイト以上の互換範囲を分類した | conditional | **conditional_met**（範囲は確定・独立確認待ち） | 案 1 採用（家主承認）。478 の上限を撤廃し、479〜513 バイトを KB01 で確認。承認範囲外（作成操作 ID が 512 超 等）は保留として明記 |
| 29 | 現地・隔離復元の正常往復を確認した | not_met | **conditional_met**（技術確認。独立確認待ち） | KA01: 旧世代 1・2・4・7 の正規バックアップが、隔離復元→現地復元（文書集合を空へ）→出力→再検証→元の DB に依存しない隔離復元→通常利用→再出力→再復元（3 回）で成立。JE01 の残件（隔離復元の全体拒否）は解消 |
| 39 | 過去の Gate・完了条件への影響を評価した | conditional | conditional_met | 2B-0K で期待値を変更した 3 試験を明示（`reviews/phase-2b-0k-review-response.md` §3）。他の全試験は無変更 |

上記以外の 43 項目: 判定の変更なし（met）。確認: 全件試験で既存の試験を削除・無効化していない（既存 149＋追加 6）。

## 2. J-G（§42）の変化

| Gate | Codex 2B-0JR | 2B-0K | 根拠 |
|---|---|---|---|
| J-G01 | met | met | JA01（無変更で通過） |
| J-G02 | met | met | JB01・JB02 |
| J-G03 | met | met | JA01・JB01・JB02・JE01 |
| J-G04 | met | met | 履歴・終了記録・下書きの保全（KA02・JA01） |
| J-G05 | conditional | **conditional_met**（docSeq は正式承認。条件は独立確認） | JC01・JC02 無変更で通過。正式承認の条件（607 非採用・固定 +7・安全整数/`sequence_exhausted`/容量の維持）を `storage-counter-key-contract-proposal.md` に反映 |
| J-G06 | conditional | **conditional_met** | JD01（期待値変更）・IB01（期待値変更）・KB01・KB02。承認範囲外の残存事項あり |
| J-G07 | not_met | **conditional_met**（技術確認。独立確認待ち） | JA01・JB01・JC01・JD01・JE01（期待値変更）・IG01・KA01〜KA04・KB01 |
| J-G08 | met | met | HD01・GE02・GC01・GRC01・ID01・IJ01・IJ02 |
| J-G09 | met | met（最終ソースで全件・PBT・Vitest・Playwright 等を再実施。`phase-2b0k-results.md`） | |
| J-G10 | conditional | conditional_met | Codex 原票は保全。I-G09・I-G10・S-01〜03 の原本は未入手のまま（推定しない） |

## 3. 32 問（§JR の質問）
48 項目・J-G とは別集計。JR-01・JR-02 に関する質問は、実装側の技術確認として「修正済み・独立確認待ち」。それ以外の質問の判定は変更なし。（32 問の原票は Codex の報告にあり、本書では新たな判定を加えていない。）

## 4. 承認範囲外の残存事項（家主判断まで保留）
1. 作成操作 ID（＝旧版の文書 ID と同長）が 512 を超える旧文書（文書 ID がおよそ 514 バイト以上。実測 607・2000）は、操作結果・`ev_` イベントの ID が 512 を超えるため従来どおり拒否（未承認の ID 例外が必要）。
2. 長い承認操作 ID に由来する承認 ID の超過（同上）。
3. 512 バイト条件の最終成立・技術試作の終了・正式採用・Phase 2B-1 は、Codex 2B-0KR の独立確認の後に判断。


## 5. 追加作業後の更新（限定追加完了指示書）
| 項目 | 追加作業前 | 追加作業後 | 根拠 |
|---|---|---|---|
| 項目 25（261 バイト以上の互換範囲の分類） | conditional_met | conditional_met | 全種類の調査表（`storage-legacy-id-generation-survey.md`）。承認範囲は確定、セッション ID は家主判断待ち |
| 項目 29 | conditional_met | conditional_met | KA01・KC01（旧世代の独立復旧）。独立確認待ち |
| J-G06（既存文書 ID の互換性） | conditional_met | conditional_met | KB01・KC01〜KC04。独立確認待ち。セッション ID が未承認で残る |
| J-G07 | conditional_met | conditional_met | 同上 |
| J-G10 | conditional_met | conditional_met | Codex 原票・失敗証跡を保全。I-G09・I-G10・S-01〜03 は未入手のまま |
他の項目の判定は変更なし。JR-02 は部分解消候補（残: セッション ID）。

## 6. 最終残件対応後の更新（旧セッション ID の限定互換性。家主承認 案 A）
- 完了チェックリスト 48 項目・32 問・J-G: 評価の区分は変えない（新しい採用 Gate なし）。JR-02 は「部分解消候補」のまま、残件だった旧セッション ID（drafts／endedDrafts ≥513 バイト）の保全を実装・試験した（解消候補への更新は 0KR の独立確認に委ねる）。
- 記録が変わる項目: ID の長さ契約（512 条件の対象外・限定互換の追加）、復元（現地・隔離）、履歴保全、復活防止（IR-H01 維持）、容量。いずれも試験 KD01〜KD04 で確認。内部確認であり独立レビューではない。
- 引き続き保留: 512 条件の最終確定、履歴削除、M2・R-b の旧版への適用、IndexedDB 正式採用、Phase 2B-1。
