# Phase 2B-0H 結果報告（保存基盤の安全境界統合・収束試作）

<!--counts:pass=116 fail=0 unverified=0 not_run=0 not_applicable=6 total=122-->

- 承認記録: `approvals/phase-2b-0h-approval-record.md`（承認日 2026-12-10）／指示書全文: `phase-2b0h-instructions.md`
- 作業ブランチ: `feature/phase2b-0h-storage-safety-boundary`（起点 `faa25f5e5803bf97621e511ed11873cc6ca68be8`）
- 統合された契約: `storage-safety-boundary.md`（本フェーズで新設）。不変条件 INV-H01〜H08（`storage-invariants.md` §12）。
- 実行環境: Playwright Chromium（`/opt/pw-browsers/chromium`）、合成データのみ。製品 `src/` は変更していない。

## 1. 試験結果

試験 122 件: 成功 116・失敗 0・未検証 0・未実施 0・対象外 6（`results/chromium-2b0h.json`）。
追加試験: HN01・HN02・HE01・HD01・HR01・HV01・HL01・HC01・HB01・HX01・HX02（`tests-2b0i.mjs`）、PB4（`tests-2b0h.mjs`）。
Vitest 240 件成功・eslint エラー 0・tsc エラー 0・build 成功・`git diff --check faa25f5` 問題なし（実行ログは最終報告に記載）。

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
| GE02 | 復元後の履歴: `doc.create` | null（再送は `stale_operation`） | 復元は置換で派生行を保持しない（HR-05 の修正） |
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
性能・容量の参照測定（`capacity-2b0h.json` 等）と追加シード PBT は、本報告の時点で独立ファイルとしては未取得（試験内の容量境界検査・PB1〜PB4 の結果は `chromium-2b0h.json` に含まれる）。
