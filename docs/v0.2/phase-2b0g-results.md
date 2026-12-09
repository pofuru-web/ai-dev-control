# Phase 2B-0G 結果報告（保存基盤の不変条件・復旧契約集中修正）

実装者の自己評価です。内部レビューは同一セッションの読み取り専用サブエージェント 2 件で、正式な独立レビュー（Phase 2B-0GR）ではありません。

<!--counts:pass=104 fail=0 unverified=0 not_run=0 not_applicable=6 total=110-->

正式結果: `tools/prototype/phase-2b0/results/chromium-2b0g.json`（Chromium 153、Node v22.23.4、110 件: pass 104 / fail 0 / unverified 0 / not_run 0 / not_applicable 6。既存 96 件は pass 90・NA 6 を維持、追加 14 件が全て pass）。
修正前の再現 `results/pre-fix/2b0g-before-fix.json`（作業基点 5d97dff の隔離 worktree）、修正後 `2b0g-after-fix-compare.json`、`pbt-2b0g.json`、`recovery-2b0g.json`、`capacity-2b0g.json`、`provenance-2b0g.json`（測定開始 HEAD・ソース SHA-256・コマンド）。`partial.json` は正式結果ではなく未コミット。

## 1. 結論
- 試作 Gate: **met**。採用 Gate 全体: **not_met**（残存事項 5 件。正式採用はしない）。
- **F6（旧版由来の長い識別子の互換方式）は家主の承認が必要で未解決。完了条件 16 が未達のため、技術試作の正式な終了可能とは断定しない。**
- 品質: Vitest 240/240、Playwright 51/51、純粋ロジック 12/12、ESLint・tsc・build 成功、`git diff --check 5d97dff` 成功。

## 2. 修正前の再現（作業基点 5d97dff）と修正後
| 項目 | 修正前 | 修正後 |
|---|---|---|
| FR-H01 | blocked 後に退役物理名を openDb → 通常 DB として作成・保存 ok → sweepGarbage 後に DB 消失 | `InternalName` で拒否 |
| FR-H02 新規隔離復元 | 旧操作 `replayed:true` | `stale_operation` |
| FR-H02 既存 DB（実行前バックアップ） | 同じ操作 ID が新規操作として実行 | `stale_operation` |
| FR-H03 担当者 | 参照中の担当者を削除 ok | `referenced_by_tasks` |
| FR-H03 Infinity | 保存 ok → 往復で null | `bad_input` |
| F1 | 完全削除（B=1288→A=1153）で増加は再現されず | 規則を適用（再現されないが検査は実施） |
| F3 | 測定用封印を通常 restoreIntoFresh が受理（出力不能 DB ができる） | `measurement_seal_rejected` |
| F4 | 通常上限超過状態で小さな下書き終了が `capacity_exceeded` | 減量は ok |
| F6 | 通常 API は 256B 超を拒否・取り込み済み長 ID は編集不可・出力と復元は可 | 変更なし（未解決） |
| F2 | 予約領域の枯渇は再現手段が重い（約 2000 回の復元）。測定モードで状態を作って契約を検証 | 現地復元は拒否・隔離復元で運用復帰（GRC01） |
F5・F7 は再現対象となる既存の問題が特定できず（原票未取得）、コード調査と GB01 で確認。

## 3. 家主承認事項・FR・F の対応
| 項目 | 実装 | 主なファイル | 試験 | 判定 |
|---|---|---|---|---|
| FR-H01 | 内部名前空間の分離、reclaim の内部名拒否、creatorToken 無効化 | store/isolated | GN01 GN02 PB3 | 解消 |
| FR-H02 | 新実行世代、履歴保持（retired）、世代つき操作 ID、header.epoch | store/backup | GE01-03 PB2 PB3 | 解消 |
| FR-H03 参照 | assignee の保存・削除・検証 | store | GR01 PB3 | 解消 |
| FR-H03 値 | valueProblem（保存・復元・取り込み・複製後検査） | store/backup/migrate | GV01 PB3 | 解消 |
| F1 | deleteDocFull に変更後実測の容量判定 | store | GC02 | 解消 |
| F2 | 復旧契約（拒否→隔離復元→減量→復帰） | 契約書・試験 | GRC01 | 成立 |
| F3 | 全封印を通常入口で再検査 | backup | GS01 | 解消 |
| F4 | B/A 規則（runCap） | store | GC01 | 解消 |
| F5 | 複製・Blob の前に検査 | backup | GB01 | 解消 |
| F6 | 調査・特性記録のみ | — | GL01 | **未解決（承認待ち）** |
| F7 | 調査: 新規 ID は 256B で派生レコードは余裕内。取り込み ID は F6 に依存 | — | — | 調査完了 |
S-01 成立（GE）、S-02 維持（GC02 の被参照版拒否）、S-03 維持（既存 DH04）、方式 C 維持、M2 保留。

## 4. 追加 Gate と判定
| Gate | 判定 | 根拠 |
|---|---|---|
| G-G01 | met | GN01 GN02（G1-16） |
| G-G02 | met | GE01-03（G1-17） |
| G-G03 | met | GR01 GV01（G2-16）＋API 対応表 |
| G-G04 | met | GC01 GC02（G3-16） |
| G-G05 | met | GRC01（G3-17） |
| G-G06 | met | GS01（G3-18） |
| G-G07 | **未達** | GB01・GL01 は pass だが、F6 の互換方式が未承認（RESIDUAL R-6） |
| G-G08 | met（限定） | PB3（G2-17）・API 対応表。openPhysical/deleteDb の module 境界は設計課題 |
| G-G09 | met | 既存 96 件維持・品質検査・修正前後比較・provenance |
既存 Gate（G1-1〜G3-15）は削除・緩和していない。

## 5. 既存試験の期待値変更（理由と承認済み仕様）
DH01b（新規隔離復元の epoch 2→3: 元の結果の世代より後を確立。FR-H02）、DM04・EH03（復元後の旧操作の再送は拒否へ。FR-H02/S-01）、EH04a（NaN は bad_input。FR-H03）、EC04（安全整数超は検証入口で unsupported_value。FR-H03）。PB2 のモデルは旧世代再送の拒否を反映。いずれも安全検査を弱めていない。

## 6. P-01〜P-15
P-01〜P-10・P-14・P-15 は合格（FR-H01〜H03 の反証が閉じたことを GN/GE/GR/PB3 で確認）。P-11〜P-13 は限定合格（EH01b の固定待機が残る。本修正と無関係）。

## 7. 既存 14 項目の技術検証計画
今回の変更で影響する項目 8（保存・復元）は条件付き合格のまま。F6 未解決のため旧版取り込みの項目は限定合格。他は変更なし。

## 8. PBT
PB1: 200 シード × 100 = 20,000 操作。PB2: 120 シード × 50（1008・1011・1012 は回帰シード）。PB3（新規・独立モデル）: 120 シード × 30 = 3,600 操作、9 種類。全て pass。2B-0FR の追加シードは原票未取得のため未再実行。

## 9. 性能（本実装前の設計課題）
`capacity-2b0g.json`（2B-0F と同条件）: 33,000 件・15.28MiB の通常書き込み 953ms（2B-0F の報告 877ms・独立レビュー 457〜540ms は別環境・別データ）、出力 2.5s、復元 6.1s。通常状態の書き込みは走査 1 回で、変更前の再測定は通常上限超過時のみ。全件走査 O(総量)・トランザクション保持・複数タブ・増分容量管理・カウンタ整合性・破損時の再計測・復元時の再構築は本実装前の設計課題。

## 10. 残存事項
- A（正式採用前に解決必須）: F6 互換方式の承認と実装。
- B（本実装前の設計課題）: 容量計測の性能、予約領域の有限性、世代つき操作 ID の製品方式（任意文字列 ID は結果が無い旧操作を区別できない）、header.epoch（加算的な任意項目）が互換仕様変更に当たるかの判断、openPhysical/deleteDb の module 境界。
- C（本実装中）: importV01 の参照検査（旧版パーサ依存）、endedDrafts が復元で置換される、reviseDoc・approve への値試験、PB3 の網羅、testOnly/measurement の製品ビルド除外、EH01b の固定待機、並行割り込み試験、`-0` の旧版取り込み。
- D（本番公開前）: Firefox・WebKit・実 Safari・iPhone・長期保存・実メモリ圧・ディスク枯渇・プロセス強制終了・電源断は未検証。

## 11. 完了条件 35 項目
未達: 16（重要な未承認互換仕様 F6）、15 の一部（F6 修正）、34 は最終コミット後に最終報告で確認。他は達成（35「正式採用等へ進んでいない」を含む）。

## 12. 取得できなかった資料
2B-0FR 独立レビュー原票・反証コード・測定 JSON（/workspace は存在しない）、2B-0F 内部レビュー F1〜F7 原票、S-01〜S-03 の承認記録原本、2B-0F 最終報告の原本（会話内の要約のみ）。推測で再構成していない。
