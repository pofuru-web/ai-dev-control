# Phase 2B-0H 結果報告（保存基盤の安全境界統合・収束試作）

<!--counts:pass=120 fail=0 unverified=0 not_run=0 not_applicable=6 total=126-->

- 承認記録: `approvals/phase-2b-0h-approval-record.md`（承認日 2026-12-10）／指示書全文: `phase-2b0h-instructions.md`
- 作業ブランチ: `feature/phase2b-0h-storage-safety-boundary`（起点 `faa25f5e5803bf97621e511ed11873cc6ca68be8`）
- 統合された契約: `storage-safety-boundary.md`（本フェーズで新設）。不変条件 INV-H01〜H08（`storage-invariants.md` §12）。
- 実行環境: Playwright Chromium（`/opt/pw-browsers/chromium`）、合成データのみ。製品 `src/` は変更していない。

## 1. 試験結果

試験 126 件: 成功 120・失敗 0・未検証 0・未実施 0・対象外 6（`results/chromium-2b0h.json`）。追加完了指示書での追加試験: HX03（名前確保の失敗注入）・HH01（履歴保全）・HI01（ID 長規則）・HM01（性能・容量の参考測定）。
追加試験（初回）: HN01・HN02・HE01・HD01・HR01・HV01・HL01・HC01・HB01・HX01・HX02（`tests-2b0i.mjs`）、PB4（`tests-2b0h.mjs`）。
Vitest 240・Playwright 51・純粋ロジック 12・eslint・tsc・build・`git diff --check faa25f5` はすべて成功（`results/quality-2b0h.json`）。

## 2. 承認項目 S-01〜S-09

| 項目 | 内容 | 結果 |
|---|---|---|
| S-01〜S-03 | 2B-0G までの承認（容量・方式 C・M2 保留等）。原本は未提供のため再掲のみ | 維持（変更なし） |
| S-04 | 旧版由来の長い ID を互換保持（編集・参照・削除・出力・復元で保持。新規の 257 バイト以上は拒否） | HL01・GL01 で成立 |
| S-05 | DB 固有の操作世代（`g<epoch>.<dbId>.<suffix>`、全通常書き込みで必須） | HE01・GE01〜03・PB3・PB4 で成立 |
| S-06 | 終了済み下書きの復活禁止（現地復元・再接続・隔離復元） | HD01 で成立 |
| S-07 | バックアップ互換範囲（旧形式の読み取り・DB 固有 ID を出力に含めない） | HB01 で成立 |
| S-08 | 保存値の厳密化（配列の追加プロパティ・孤立サロゲート・不正 epoch 等を明示拒否） | HV01 で成立 |
| S-09 | 通常上限超過時は正味減量操作のみ許可 | 既存 GC01・GC02・GRC01 を維持（HC01・HX02 を追加） |

## 3. 追加 Gate H-G01〜H-G10

| Gate | 結果 | 根拠試験 |
|---|---|---|
| H-G01 名前確保 | met | HN01・HN02・HX01・GN01・GN02 |
| H-G02 操作世代 | met | HE01・GE01〜03 |
| H-G03 下書き | met | HD01 |
| H-G04 共通保存契約 | met | HR01・HV01・GR01・GV01 |
| H-G05 容量と派生行 | met | HC01・HX02・GC01・GC02 |
| H-G06 旧版互換 | met | HL01・GL01 |
| H-G07 復旧・処理予算 | met | GRC01・GS01・GB01・HB01 |
| H-G08 バックアップ互換 | met | HB01・HV01・GE01 |
| H-G09 回帰・PBT | met | PB1〜PB4（PB2 は回帰シード 1008・1011・1012 を含む） |
| H-G10 証跡・範囲 | 手動確認 | 変更は `docs/v0.2/` と `tools/prototype/phase-2b0/` のみ。package.json・lock・`src/` 無変更。成果物の一覧は §7 |

採用 Gate 全体は **not_met のまま**（M2 保留・正式採用の判断は家主。残存事項 4 件は 2B-0G から継続）。本フェーズは採用を宣言しない。

## 4. HR-01〜HR-10 の修正前後

`tools/prototype/phase-2b0/results/pre-fix/2b0h-before-fix.json` と `2b0h-after-fix.json`（`compare-2b0h.mjs`）。2B-0GR の原本の反例コードは提供されておらず、独立に再現した（HR-09 は挙動として再現できず、静的検討のみ。HR-10 は Gate と証跡の対応表で対処）。

| HR | 修正前 | 修正後 |
|---|---|---|
| HR-01 | 通常保存後に名前確保が成功し得る | `target_exists`・データは論理名から可視 |
| HR-02 | 旧操作が新規実行・別 DB の操作が受理 | `foreign_operation` / `stale_operation` |
| HR-03 | 終了済み下書きが復活 | `stale_session` |
| HR-04 | 不正な旧版入力が取り込まれる／数値セッション保存 | `integrity` / `bad_input` |
| HR-05 | 8MiB 行の復元後に出力不能 | 出力可能 |
| HR-06 | 配列追加プロパティ・孤立サロゲート・文字列 epoch を受理 | `bad_input` / `invalid_epoch` |
| HR-07 | 長い旧版 ID が編集不能 | 編集可能（S-04） |
| HR-08 | 低水準 `deleteDb` が生きた DB を削除 | 再公開せず、garbage 記録を必須化 |

## 5. 既存試験の期待値変更一覧（弱めていない根拠）

試験の削除・無効化はない。変更はすべて承認済み仕様（S-04〜S-08）に従う。

| 試験 | 旧 | 新 | 理由 |
|---|---|---|---|
| DM01a | 孤立サロゲート: `integrity` | `unsupported_value` | S-08（値の厳密化で拒否位置が早まった。拒否は維持） |
| EH04a・EC02・tests-pbt | 下書き ID の完全一致 | 接尾辞で比較 | S-05（ID に世代・DB 固有 ID が入る。内容の同一性検査は維持） |
| FC03b | 操作 ID 256 バイト境界は接尾辞 | 全体 ID で判定 | S-05 |
| GE01 | 新 DB への旧操作: `stale_operation` | `foreign_operation` | S-05（別 DB の操作として拒否。拒否は維持） |
| GE02 | （追加完了指示書 §4 により、期待値を元の `doc.create`＝履歴保全へ戻した。変更なし） | — | 履歴保全は承認済み契約。行を書き換えずに保全する方式で HR-05 も解消 |
| GV01 | 孤立サロゲートを許容集合に含む | 除外（HV01 が拒否を検査） | S-08 |
| GL01 | 長い ID の更新・削除: `id_too_long` / `ok` | `ok` / `ok` | S-04 |
| PB3 | 旧操作: `stale_operation` | `foreign_operation` | S-05 |
| PB2 モデル | セッション・終了済みを 1 世代で比較 | 世代ごとのラベル・接尾辞比較 | S-05/S-06 |

## 6. 内部レビュー（独立 2 件）への対応

詳細は `reviews/phase-2b-0h-review-response.md`。High/Medium は修正し、HX01・HX02 を追加。Low は §8 の残存リスクへ記載。

## 7. 成果物

`storage-safety-boundary.md`・`phase-2b0h-instructions.md`・`approvals/phase-2b-0h-approval-record.md`・本書・`reviews/phase-2b-0h-review-response.md`・`codex-review-request-2b-0hr.md`・`results/chromium-2b0h.json`・`results/pre-fix/2b0h-*.json`・試験コード一式。
性能・容量の参照測定と PBT の追加シード実行は §9 のとおり（取得できなかったものは「未取得」と明記）。

## 8. 残存リスク（A=承認済み範囲外・B=仕様判断待ち・C=実装上の軽微・D=環境）

| ID | 重大度 | 区分 | 内容 |
|---|---|---|---|
| R-H1 | Low | C | 復元で長い ID の下書きセッションは終了できない（`deleteDocFull` のみ）。 |
| R-H2 | Low | C | 内部関数の `reclaimStale` は呼び出し側が `now`・`ttlMs` を指定できる（内部専用。ハートビートなし）。 |
| R-H3 | Low | C | `buildCompatFile` が未公開の隔離 DB を読める。 |
| R-H4 | Low | C | ID の大文字小文字は正規化しない（別キーとして扱い、二重効果はない）。 |
| R-H5 | Low | C | `Repo.load`・`newOpId` 等が閉じた DB で例外を投げる（結果オブジェクトではない）。 |
| R-H6 | Low | C | `openPhysical` が blocked 後の接続を閉じない。 |
| R-H7 | Low | C | 現地復元が総量上限の約 150 バイト以内で、隔離復元は成功し現地復元は拒否される場合がある。 |
| R-H8 | Low | C | 復元後に最大 epoch（2^53-2）の境界で再復元できない。 |
| R-A1 | Medium | B | 復元側の ID 長の一般規則は未承認（行長と総量の契約で出力不能な状態は防ぐ）。 |
| 継続 | — | A/B | M2 保留・IndexedDB 正式採用・2B-1 は未承認のまま。 |

## 9. 未取得・提供されなかった資料

2B-0GR 独立レビュー原本・反例コード・測定 JSON、2B-0FR レビュー、2B-0G の承認原本・最終報告原本、S-01〜S-03 の承認記録原本、共通開発規則原本。保存した指示書は書き起こしで、原本との SHA-256 照合は未実施。
性能・容量の参考測定は HM01 の結果を `capacity-2b0h.json` に、追加シード PBT は `pbt-extra-seeds-2b0h.json`・`pbt-regression-seeds-2b0h.json` に保存した（§10）。

## 10. 追加完了指示書（`phase-2b0h-completion-instructions.md`）への対応

### 10.1 未実施試験
Playwright 51/51 成功（`PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test --trace off`。既定の起動では Playwright の headless shell が環境に無く全件起動失敗するため、config が想定する既存 Chromium のパスを指定した。ブラウザの新規導入はしていない）。純粋ロジック 12/12。
追加シード（既定と異なる範囲）: シード 3001〜3040 を PB1〜PB4 へ `ADC_PBT_SEEDS` で指定（選択方法: 既定の 1〜100・1001〜1100・2001〜2100 と重ならない連続範囲を固定）。全て成功。回帰シード 1008・1011・1012 も PB1〜PB4 で成功。

### 10.2 操作履歴の保持契約（§4）
2B-0H の途中実装は「復元は置換で履歴を保持しない」へ変更していたが、これは承認済みの履歴保全契約（`storage-contracts.md`「復元で操作記録を切り捨てない」）の無断削除に当たるため**修正した**。
| 項目 | 2B-0G の契約 | 途中実装（誤り） | 現在 |
|---|---|---|---|
| 旧操作の再実行 | 拒否 | 拒否 | 拒否（`stale_operation`／別 DB は `foreign_operation`） |
| 現在世代の冪等再送 | 元の結果 | 同左 | 同左 |
| 過去結果の照会 | 可（履歴保持） | 復元前の結果が失われる | 可（復元前の行を無変更で保全） |
| 現地復元の履歴 | 保持（`retired` 印を付与） | 保持せず | 保持（**行を書き換えない**。印なし。HR-05 の 8MiB 問題も起きない） |
| 新規隔離復元 | バックアップの内容のみ | 同左 | 同左（元 DB の履歴は持ち込まない） |
差異: `retired` 印を付けなくなった（行を増やさない）。旧世代の行は、現在の epoch より前であることをもって整合性検査の対象外にする。履歴を残すと総量が超える復元は全体を拒否する。重要な仕様変更ではないため家主の追加承認は不要（試験 HH01・GE02）。

### 10.3 論理名の制限（§5）
接頭辞 `adc-` 全体の禁止は、既存の有効な論理名へのアクセスを失わせ得る互換変更になるため**撤回**し、禁止を `adc-catalog`（カタログ自身の物理名）だけに限定した。
- 必要な理由: `openDb('adc-catalog')` がカタログ DB を通常 DB として開き、`garbage` 行を書いて生きた DB を削除可能にできるため（低水準 API 境界の迂回）。
- 内部名前空間との衝突: 隔離領域の物理名は `<論理名>~<UUID>`（接頭辞ではなく末尾形式で判定）。`adc-` で始まる名前との衝突はない。
- 既存への影響: 製品 `src/` は IndexedDB を使用しておらず（`localStorage` のキーのみ）、既存の DB・バックアップ（バックアップは論理名を保存しない）への影響はない。`adc-` で始まる通常の論理名は開ける（HX01 で確認）。
- 代替方式: 名前空間はカタログの確保（`claimPlain`）で保護。接頭辞の予約は不要。

### 10.4 復元側の ID 長規則（§6）
`storage-safety-boundary.md`「ID の種類と長さ規則」に具体化。新規生成 256 バイト維持、旧版由来互換 ID は無制限（行 8MiB・総量 16MiB の内）、内部生成 ID（文書・承認・イベント・リンク・下書き・終了記録・操作結果）は復元でも 512 バイト以下。試験 HI01。未承認の新たな互換制限ではなく、正規の出力が必ず通る範囲（最大約 300 バイト）の規則だが、念のため家主の確認を依頼する。

### 10.5 名前確保失敗の回帰試験（§7）
HX03: `indexedDB.open` を差し替え、ゲートの解放順（待機時間ではなく Promise の解放）で順序を固定。確保後・作成前の失敗→確保取り下げ（退役の印・garbage・物理 DB なし）→正当な再試行→論理名から再アクセス、別の open が同じ確保を使っている間の遅れた失敗が確保とデータを保全、隔離作成の作成前失敗が論理名を退役させない。これにより `abandonPlain`（open 数の計数）を追加した（遅れた失敗が成功した open の確保を外す不具合を、試験設計中に発見して修正）。

### 10.6 HR-09
挙動として再現できず、静的検討のみ（処理予算の検査順序は GB01・HB01 で確認）。再現できなかったことを解消の証明とはしない。

### 10.7 性能・容量の参考測定（HM01 → `results/capacity-2b0h.json`）
合成データ・Chromium・このコンテナの 1 回の測定で、合否基準ではない参考値。安全性（出力→検証→現地復元→隔離復元の成功）のみ断定。
| 規模 | ファイル | 書き込み | 出力 | 検証 | 現地復元 | 隔離復元 |
|---|---|---|---|---|---|---|
| 1MiB | 1.0MiB | 28ms | 31ms | 34ms | 57ms | 68ms |
| 4MiB | 4.0MiB | 116ms | 75ms | 108ms | 185ms | 199ms |
| 14MiB | 14.0MiB | 782ms | 255ms | 397ms | 541ms | 565ms |
JS ヒープは 14MiB の段階で約 83MB→282MB（参考）。ブラウザ全体のピークメモリは未測定。実メモリ使用量の保証・本格的な最適化は範囲外。

### 10.8 証跡とソースの対応
`results/provenance-2b0h.json`: 測定対象ソース（`results/` を除く試作ディレクトリ全体）の SHA-256 `933a6509974be7e96b7c787ba340f118e9e8f77f6eac6ddfdafea08aa14d1136`。全体試験・追加シード PBT・回帰シード PBT・HM01 のいずれもこの値で測定し、最終コミットのソースと一致する（`results/make-evidence-2b0h.mjs` で再計算可能）。`recovery-2b0h.json`・`compatibility-2b0h.json`・`capacity-2b0h.json`・`quality-2b0h.json`・`before-after-2b0h.json` は `chromium-2b0h.json` 等からの抽出・整理で、対応元をファイル内に記載した。

評価表（P-01〜P-15・既存 14 項目・S-01〜S-09・H-G01〜H-G10・完了条件 44 項目・内部書き込み経路）は `phase-2b0h-evaluation-tables.md`。
