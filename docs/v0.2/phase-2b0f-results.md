# Phase 2B-0F 結果報告（保存基盤最終集中修正・容量契約の完成）

実施者の自己評価です。正式な独立レビューは Phase 2B-0FR で行います（本フェーズでは Codex は使っていません。内部レビューは読み取り専用のサブエージェント 2 件）。

<!--counts:pass=90 fail=0 unverified=0 not_run=0 not_applicable=6 total=96-->

正式結果 JSON: `tools/prototype/phase-2b0/results/chromium-2b0f.json`（Chromium、96 試験: pass 90 / fail 0 / unverified 0 / not_run 0 / not_applicable 6）。
修正前の再現: `results/pre-fix/2b0f-before-fix.json`。修正前後の比較: `results/pre-fix/2b0f-after-fix-compare.json`。容量・性能の測定: `results/capacity-measurements-2b0f.json`。
`partial.json`（絞り込み実行）は正式結果ではなく、コミットしていません。過去の正式 JSON は上書きしていません。

## 1. 総合検証

| 項目 | 結果 |
|---|---|
| 既存プロトタイプ試験 86 件 | 削除・弱体化なし（仕様に沿った 2 種類の変更のみ。§7） |
| 試作の Gate（試験で扱う範囲） | met |
| 採用 Gate 全体 | not_met（未検証・未実施の残存事項 4 件。正式採用はしない） |
| Vitest | 240 / 240 pass |
| Playwright | 51 / 51 pass |
| ESLint / tsc / build / git diff --check | 問題なし |

## 2. R-01〜R-15 の状態

| ID | 内容 | 状態 | 検証 |
|---|---|---|---|
| R-01 | 保存総量と復元可能量の不整合 | 修正（総量 16MiB・予約 256KiB。根拠は容量契約書） | FC01, FC02, F-G01/02 |
| R-02 | 退役した論理名の復活 | 修正（退役印・NameRetired） | FC05, F-G05 |
| R-03 | opId・墓標の容量 | 修正（識別子 256 バイト上限・墓標のレコード検査） | FC03, FC03b, F-G03 |
| R-04 | 予算未指定の無制限経路 | 修正（既定 128MiB・不正値拒否・測定経路を分離） | FC04, F-G04 |
| R-05 | reclaimStale の世代固定 | 修正（観測した物理名を必須化） | FC06, F-G05 |
| R-06 | claim 後のクラッシュ回復 | 修正（所有者トークンまたは期限切れのみ。claim_released 検査） | FC07, FC07b, F-G06 |
| R-07 | （繰り越し） | 未対応 | C/D |
| R-08 | 旧版取り込みの容量 | 修正 | FC08, F-G07 |
| R-09 | Gate・試験・PBT 参照モデル | 修正 | F-G08 |
| R-10〜R-14 | （繰り越し） | 未対応 | C/D |
| R-15 | PBT 参照モデル補強 | 実施（シード 1008/1011/1012 は個別に原因分析。いずれも参照モデル側の欠陥で、回帰シード化） | PB1, PB2 |

## 3. 公開書き込み API と容量検査

全て同一トランザクション内で全 PORTABLE ストアを対象に検査します。

| API | 検査 |
|---|---|
| putEntity / createDoc / reviseDoc / approve / revoke / saveDraft / endDraft | 書き込み上限（総量 − 予約）。識別子長・レコード長 |
| deleteDocFull / deleteEntity | 縮小操作。総量検査は免除（墓標のみレコード長検査） |
| applyRestore | 復元イベント追加後に総量検査 |
| restoreIntoFresh | 出力・検証が総量で制限済みのためイベント無し。検証済みなら必ず復元可 |
| importV01 / buildCompatFile | 予算・レコード長・総量 |
| exportBackup / validateBackup | 総量超過は拒否（exceeds_total_limit / total_too_large） |

## 4. P-01〜P-15

P-01〜P-10、P-14、P-15 は合格。P-11〜P-13 は限定合格（EH01b の固定待機が残る、Chromium のみ）。

## 5. Gate と試験の対応

F-G01→FC01/FC02、F-G02→FC02、F-G03→FC03/FC03b、F-G04→FC04、F-G05→FC05/FC06、F-G06→FC07/FC07b、F-G07→FC08、F-G08→PB1/PB2。

## 6. 14 項目計画の判定

項目 8（保存・復元）のみ「条件付き合格」へ変更。他は変更なし。

## 7. 仕様に沿った試験の変更

1. reclaimStale に観測した物理名の引数を追加（R-05 の仕様）。
2. 規模試験（L1、B3、GT3a/b、DM01b）は、新しい総量上限・既定予算の対象外とするため測定モード（test-only）で実行。上限自体の試験は FC 系が担う。

## 8. PBT

PB1: 200 シード × 100 操作 = 20000。PB2: 120 シード × 50 操作 = 6000（22 種類）。1001〜1100 を追加し、1008/1011/1012 は回帰シード。全て pass。

## 9. 測定

総量 16MiB・復元係数 6 で 96MiB（既定 128MiB 内）、出力係数 3 で 48MiB。128MiB ÷ 6 = 21.33MiB が理論上限で、約 25% の余裕。書き込み遅延は総量に比例（15.3MiB・小レコード 33000 件で 877ms）。

## 10. 内部レビュー

2 件（読み取り専用）。確認済みの指摘は修正（openDb の補償を退役印にも適用、createIsolated と公開直前の claim_released 検査、FC02 を境界探索へ、FC07b を追加、全体実行で ADC_PBT_SEEDS 設定時は終了コード 2）。
容量レビューの未修正事項（実装者の判断で残存）:

| 指摘 | 分類 | 内容 |
|---|---|---|
| F2 | B | 予約領域が現地復元イベントで尽きると、出力可でも現地復元は不可になりうる（restoreIntoFresh と縮小は可能。約 2000 回超の復元が必要） |
| F4 | B | 書き込み上限と総量上限の間では、縮小する書き込みも拒否される |
| F1 | B | deleteDocFull は検査なし。最小文書では正味増加が数十バイトになりうる |
| F3 | C | 測定モードで封印された結果は総量検査を迂回しうる（test-only） |
| F5〜F7 | C | 検査前のコピー、取り込み ID の長さ、レコード長検査の網羅 |

## 11. 残存事項（A〜D）

- B: 書き込み遅延が総量比例。16MiB は製品規模での検証・分割出力の判断が必要。旧版の総量超過 DB は出力できない。復元イベントが予約を消費する。上記 F1/F2/F4。
- C: testOnly/measurement を製品ビルドから除外する必要。EH01b の固定待機。openDb/createIsolated の並行割り込み試験なし。ttl による孤児回復は遅い作成者を外しうる（claim_released で緩和）。退役印は消さない（設計）。sweepGarbage は garbage 名を無条件削除。R-07、R-10〜R-14 は繰り越し。
- D: 他ブラウザ・実機は未検証。

## 12. 入手できなかった原本

第 2 回 Codex レビュー原本、承認済み 2B-0E 指示書原本、S-01 原文、2B-0DR 原本、共通開発ルール原本、Phase 2B-0ER の Claude Code レビュー原本。指示書の本文に基づいて作業し、内容は創作していません。

## 13. 停止

本フェーズはここで停止します。Phase 2B-0FR、正式採用、Phase 2B-1、本番公開へは進みません。
