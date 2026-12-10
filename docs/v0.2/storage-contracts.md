# 保存基盤の契約（公開 API と低水準 API の分離・容量・予算・世代）— Phase 2B-0E 統合

試作（`tools/prototype/phase-2b0/lib/`）が守る契約。製品 `src` には未組み込み。不変条件の一覧は [`storage-invariants.md`](./storage-invariants.md)、結果は [`phase-2b0e-results.md`](./phase-2b0e-results.md)。

## 1. 公開 API（アプリが呼ぶ）と低水準 API（呼ばない）

| 区分 | API | 役割 |
|---|---|---|
| 公開（アプリ用） | `Repo.putEntity / deleteEntity / createDoc / reviseDoc / saveDraft / endDraft / deleteDocFull`、承認・取消、リンク、`opResult(opId)`、`load`、`verifyAll` | 入力凍結・型/参照検査・世代/操作 ID/容量/採番検査・単一トランザクションを内包 |
| 公開（バックアップ） | `exportBackup / validateBackup(Bytes) / applyRestore / restoreIntoFresh / acquire・releaseRestoreLease / reclaimOwned / reclaimStale / sweepGarbage` | 予算・容量・取消境界・所有トークンを内包 |
| 公開（旧版） | `migrate.parseV01 / importV01 / buildCompatFile`、`observeGeneration`（回収対象の世代の観測） | 旧版の取り込みはメモリ上の解析器のみ。旧版ストアへの実適用はしない。予算は既定 128MiB（入力 × 6 ≤ 予算。不正値は `invalid_budget`）、取り込み後のレコード・総量も検査（Phase 2B-0F） |
| 低水準（アプリ禁止） | `store.run / openPhysical / deleteDb`、`catalog.*`（`openDb` は退役名・対応表を解決する入口で、通常 DB の作成にも使う） | 容量検査・世代検査を持たない。製品化時は非公開にする（残存リスク C） |
| 試験専用 | `createIsolatedForTest`、`backup.measurement`（予算上限の迂回）、`store.testOnly.measurementMode / setTotalLimit`（総量上限の解除・縮小）、`hooks`（失敗・待機の注入）、ページ側の `__forge / __blocker / __hold / __until / __physExists / __obs` | 通常 API の上限・検査を迂回できるのは `measurement` と `testOnly` のみ。製品ビルドからの除外は本実装で必要（残存リスク C） |

## 2. 公開 API ごとの検査（9 観点）

○ = 実装し試験で確認、— = 該当なし。試験 ID は `results/chromium-2b0e.json`。

| API | 入力凍結 | 型・参照 | 世代 | 操作 ID | 容量 | 採番 | tx 境界 | 失敗時の原子性 | 主な試験 |
|---|---|---|---|---|---|---|---|---|---|
| createDoc | ○ | ○ | ○ | ○ | ○（行 8MiB） | ○（docSeq≥1・上限） | 1 tx | ○ | EC02/04/05, PB2 |
| reviseDoc | ○ | ○ | ○ | ○ | ○ | ○ | 1 tx | ○ | EC02/05, PB2 |
| putEntity/deleteEntity | ○ | ○（複合キー） | ○ | ○ | ○ | ○ | 1 tx | ○ | EC03, PB1/2 |
| saveDraft/endDraft | ○ | ○（base 規則） | ○ | — | ○ | ○ | 1 tx | ○ | EH 系, PB2 |
| 承認/取消 | ○ | ○ | ○ | ○ | — | ○ | 1 tx | ○ | EC02/03, PB1/2 |
| deleteDocFull | — | ○（被参照拒否・同 tx 再確認） | ○ | — | — | — | 1 tx | ○ | EH 系, PB2 |
| exportBackup | — | — | — | — | ○（行・予算） | — | 読取 | — | EC05/05b, PB1 |
| validateBackup | ○（bytes を slice） | ○ | — | — | ○ | ○（系列範囲） | — | — | EC02/05, PB1 |
| applyRestore / restoreIntoFresh | ○ | ○ | ○（リース） | — | ○（予算） | ○ | 1 tx + 公開前再検査 | ○ | EH01*, EH07, ST1, PB2 |
| importV01 / buildCompatFile | — | ○ | ○ | — | ○（128MiB） | ○ | 1 tx / 読取 | ○ | 旧版移行系試験 |

## 3. 世代の分離（DR-H01）

- 論理名（アプリが指定）と物理名（`<論理>~<uuid>`）を分離。対応は専用 DB `adc-catalog` が保持。物理名は世代ごとに一意で**再利用しない**。
- 回収は「隔離（reclaiming）→ 対応の解放 → 物理 DB の削除」。削除要求は旧物理名にしか届かず、後継世代に到達しない。
- 削除・オープンの待機は有界（1500ms）。`blocked` は成功扱いにせず、`sweepGarbage` が再試行する。
- TTL 回収は有限の `ttlMs` と `now` が必須（不正値は `invalid_ttl`）。

## 4. 容量契約（DR-H05）

- 1 レコードの上限は、NDJSON 行 `{"type":"rec","store":…,"value":…}` の UTF-8 バイト数（JSON エスケープ込み）で 8MiB。書き込み前に `record_too_large`。
- 保存できたレコードは、同じ上限で出力・検証・復元できる。上限を変えて既存データを読めなくする変更は禁止。
- 旧版ファイルも 128MiB 超は取り込まず、互換ファイルも 128MiB 超は出力しない。

## 5. 予算（DR2-M02）

- 既定 128MiB（試作の基準値として維持）。指定できるのは**正の安全な整数かつ 128MiB 以下**。`Infinity/NaN/0/負数/小数/型違い/上限超` は `invalid_budget`。呼び出し側は厳しくできるが緩められない。
- 規模・メモリ測定は `backup.measurement`（試験専用）のみが上限を超えられる。

## 6. 採番・枯渇（S-03・DR-H04）

- 正整数の系列（`docSeq` 等）は 0 を拒否。`changeSeq` は 0 が正常。上限（安全整数の最大）まで到達可、超過は不可。次の文書番号の発行は MAX−1 まで。
- 枯渇は安全停止（`sequence_exhausted`）。復旧機能・BigInt・新系列・リセットは持たない。読み取りと出力は動く。

## 7. 固定待機の限界

固定時間の待機が残る試験（EH01b の `setTimeout(0)`、DH01f・DH03b・GT1a の固定遅延、ポーリング `__until`）は「その順序で競合を作れた」ことの確認であり、競合が起きないことの証明ではない。これらの試験だけを根拠にせず、状態遷移試験（ST1）とプロパティ試験（PB1/PB2）、機構の独立実証（EC01r）を併用する。

## 8. Phase 2B-0F の追補

- 容量契約（総量 16MiB・予約 256KiB・ID 256 バイト・墓標）: [`storage-capacity-contract.md`](./storage-capacity-contract.md)。全データ増加経路は `capacity_exceeded`（同 tx）、`exceeds_total_limit`（出力）、`total_too_large`（検証）で守る。
- 予算の未指定は既定値 128MiB（export・validate・validateBytes・旧版取り込み・互換出力）。不正値は全入口で `invalid_budget`。
- 世代: 退役した論理名は `openDb` で `NameRetired`（通常 DB として復活させない）。`reclaimStale` は観測した物理名（`observeGeneration`）の指定が必須で、回収の直前に現在の世代との一致を確認する（`generation_changed`）。対応表だけが残った状態（claim 後・物理 DB 作成前の中断）は、所有者トークンまたは期限切れの確認で `released_orphan` として回復する。
- 公開 API の検査表の更新: `endDraft`・承認・`deleteDocFull`・`importV01` に ID 長・レコード・総量の検査を追加（上記 §2 の「容量」列は 16MiB の総量上限を含む）。

## 9. Phase 2B-0G の追加契約（要約）
- 公開 API は内部物理名（`<論理名>~<UUID>`）を通常 DB として開く・作る・回収できない。
- 復元は新しい実行世代を確立し、旧世代の操作は結果の有無に関わらず `stale_operation`。復元で操作記録を切り捨てない（履歴として保持。対象が無いものは `retired:true`）。バックアップ header に任意項目 `epoch` を追加（旧ファイルは epoch 無しでも読める）。
- tasks.assigneeAgentId は実在すること。参照中の担当者は削除できない。
- 保存値は JSON で意味が変わらない値のみ（Infinity・NaN・-0・undefined・BigInt・非 plain・疎配列・循環・安全整数超の整数を拒否）。復元・検証の入口にも同じ検査。
- 容量は変更前 B・変更後 A の実測で判定（A≤N、または A<B の減量）。完全削除にも適用。
- 全ての封印は通常の入口で総量を再検査する（測定用封印の迂回を排除）。

## 10. Phase 2B-0H の契約の統合先

2B-0H の契約（名前確保・所有権、DB 固有の操作世代、下書きセッション、保存値・参照、旧版 ID 互換、バックアップ互換、隔離復旧）は
[`storage-safety-boundary.md`](./storage-safety-boundary.md) に統合した（重複文書を作らない）。S-04〜S-09 の承認内容との対応は `phase-2b0h-results.md` の S 対応表。
