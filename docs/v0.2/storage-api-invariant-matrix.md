# 全公開 API と不変条件の対応表（Phase 2B-0G・指示書 §20）

lib の export・呼出元（`page/index.html` の `window.proto`、試験）から調査した一覧。列: NS=名前空間検査 / GEN=世代検査 / VAL=入力値検査（freezeInput/valueProblem）/ REF=参照整合性 / ROW=レコード長 / TOT=総量 / BUD=予算 / ATOM=原子性の根拠 / MEAS=測定モードとの関係。○=実施、−=対象外（理由）、△=限定。

## 書き込み（Repo）
| API（store.mjs） | 対象ストア | NS | GEN | VAL | REF | ROW | TOT | BUD | ATOM | MEAS | INV | 試験 | 判定 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| putEntity | projects/agents/tasks/workSessions（+meta） | − | epoch+managedRevision | ○ | ○（tasks.assignee 追加） | ○ | ○（runCap） | − | 単一 tx | 総量上限を外す | G04 G05 G06 G08 | GR01 GV01 FC03 PB3 | 合格 |
| deleteEntity | 同上 | − | epoch | − | ○（agents←tasks 追加） | − | 縮小のみ（検査不要。増加なし） | − | 単一 tx | − | G04 G08 | GR01 PB3 | 合格 |
| createDoc | documents/revisions/links/events/opResults/counters | − | ○（opLookup stale） | ○ | ○ | ○ | ○ | − | 単一 tx | 同上 | G03 G04 G05 G06 | GE01-03 GC01 | 合格 |
| reviseDoc | documents/revisions/links/events/opResults | − | ○ | ○ | ○ | ○ | ○ | − | 単一 tx | 同上 | G03 G05 G06 | GE02 FC03 | 合格 |
| approve / revoke | approvals/events/opResults | − | ○ | ○ | ○（版・ハッシュ） | △（承認行は版より小さい） | ○ | − | 単一 tx | 同上 | G03 G06 | EH03 FC03 | 合格 |
| saveDraft / endDraft | drafts/endedDrafts | − | epoch | ○ | ○（基底版） | ○ | ○（減量可） | − | 単一 tx | 同上 | G04 G07 | GC01 EH04a | 合格 |
| deleteDocFull | documents/revisions/links/drafts/endedDrafts/events | − | epoch＋確認番号 | − | ○（S-02） | ○（墓標） | ○（今回追加） | − | 単一 tx | 同上 | G01 G06 G10 | GC02 FC03 | 合格 |
| newOpId / opResult / load / state / verifyAll | meta/opResults（読み取り） | − | − | − | − | − | − | − | 読み取り専用 tx | − | G03 | GE01 | 合格（opResult は永続状態を変えない） |

## 復元・出力・取り込み（backup.mjs / migrate.mjs）
| API | NS | GEN | VAL | REF | ROW | TOT | BUD | ATOM | MEAS | INV | 試験 | 判定 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| exportBackup | − | 世代は header.epoch（任意項目）に出力 | − | − | ○ | ○ exceeds_total_limit | ○ | readonly tx 1 回 | 測定入口のみ予算上限を外す | G05 G06 | FC01 GRC01 | 合格 |
| validateBackup / validateBackupBytes | − | − | ○（今回追加: 復元入口でも valueProblem） | ○ verifySnapshot（assignee・revision author・主キー） | ○ | ○ total_too_large | ○（複製前に検査 F5） | 書き込みなし | 封印に measure/total を記録 | G04 G05 G09 | GV01 GR01 GB01 | 合格 |
| applyRestore | − | 新 epoch・履歴保持（retired） | ○（検証済み入力のみ） | ○ | ○ | ○（復元イベント後に判定） | ○ | 単一 tx（拒否で全巻き戻し） | 通常入口は全封印を再検査 | G01 G03 G06 G08 G09 | GE02 GRC01 GS01 | 合格（予約領域は有限: 残存 B） |
| restoreIntoFresh | ○（内部名拒否） | 新 epoch（header.epoch・結果の最大 epoch より後） | ○ | ○ | ○ | 検証済み入力に依存（再検査は封印時の総量） | ○ | 未公開→公開の 3 段・失敗時は回収 | 同上 | G01 G02 G03 G09 | GE01 GN01 GS01 | 合格 |
| acquireRestoreLease / releaseRestoreLease | − | token fencing | − | − | − | − | − | 単一 tx | − | G01 | B2 GT1 | 合格 |
| importV01 | − | epoch 検査 | ○（今回追加） | △（旧版パーサに依存。assignee 検査なし） | ○ | ○ | ○ | 単一 tx | − | G04 G05 | FC08 | 限定合格（F6: 長 ID は未解決） |
| parseV01 / buildCompatFile | − | − | − | − | − | − | ○ | 書き込みなし | − | G10 | FC08 FC04 | 合格 |

## 名前・世代・回収（store/catalog/isolated）
| API | NS | GEN | ATOM | INV | 試験 | 判定 |
|---|---|---|---|---|---|---|
| openDb | ○（内部名拒否・退役印・creatorToken 無効化） | catalog 解決 | 作成後の競合は取り下げ | G01 G02 | GN01 GN02 FC05 | 合格 |
| createIsolated / createIsolatedForTest | ○ | claim | claim→作成→claim_released 検査 | G01 G02 | GN01 FC07 | 合格 |
| reclaimOwned / reclaimStale / observeGeneration | ○（今回追加: reclaim は内部名拒否） | 観測した物理名を必須 | 論理的隔離→対応解除→物理削除 | G01 G02 | FC06 EC01 EH06 | 合格 |
| sweepGarbage / deleteOwned | garbage は release が記録した物理名のみ | 後継は garbage に入らない | 再試行可 | G01 | GN01 | 合格 |
| openPhysical / deleteDb（store.mjs の export） | **未保護（lib の内部低水準 API）** | − | − | G02 | − | **B/C: 製品ビルドでは公開しない。module 境界の確定は本実装前の設計課題** |
| catalog.* | catalog 内部 | − | catalog tx は単一 | − | − | 内部 |
| testOnly / backup.measurement | − | − | − | G09 | GS01 | 試験専用（製品ビルドから除外する必要: C） |
| m2.mjs / merge3.mjs / approval.mjs / canonical.mjs（純粋ロジック） | − | − | − | − | 純粋ロジック 12 件 | 対象外（永続化なし。M2 は保留） |

## 不変条件 INV-G01〜G10 と既存定義の対応
G01=INV-01/02（公開後の削除権失効・データ保全）、G02=新規（名前空間。R-02・DR-H01 の拡張）、G03=S-01・DR2-M03、G04=INV-04・H03、G05=INV-03 の拡張（保存値）、G06=R-01 容量契約、G07=新規（F4）、G08=INV-06・原子性、G09=INV-08・R-04・F3、G10=S-01〜S-03・方式 C。既存 ID は置換していない。

---

# 2B-0H 更新: 公開 API・内部書き込み入口の対応表（指示書 §20。2B-0G の表を置換する判定）

2B-0H で変わった列の意味: **受付世代**＝DB 固有 ID（`dbId`）＋実行世代（`epoch`）の検査、**所有権**＝カタログの名前確保・所有者トークン、**派生行**＝その API が作る・書き換える行。
「検査関数が呼ばれている」ことではなく、入力→最終状態→トランザクション境界のどこで検査するかを記す（詳細は [`storage-safety-boundary.md`](./storage-safety-boundary.md)）。

## A. 書き込み（Repo・migrate・backup）
| API | 用途 | 対象 DB | 受付世代 | 所有権 | 入力値・主キー | 参照 | レコード長・総量・予算 | tx・派生行 | 冪等性 | エラー時の保全 | 対応試験 | 残存制約 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `putEntity` | 管理 4 種の保存 | 開いた DB | `ctx.epoch`＋managedRevision（`guard`） | 論理名は `openDb` が確保済み | `freezeInput`→`valueProblem`（複製に対する検査）。ID は新規のみ 256B。**既存の長い ID は同 tx で記録の存在を確認して免除** | project/assignee/task の存在・所属 | `recordTooLarge`・`overCapacity`（A≤N、A>N なら A<B のみ） | 単一 tx。派生行なし | 同じ内容の put は上書き（冪等） | abort で全巻き戻し | GR01 GV01 HV01 HL01 HR01 GC01 | 容量計測は全件走査 |
| `deleteEntity` | 管理データの削除 | 同上 | 同上 | 同上 | 主キーの型 | 被参照の拒否（assignee 含む） | 縮小のみ | 単一 tx | 削除済みは `bad_input` でなく成功/不在の区別なし | 全巻き戻し | GR01 HL01 PB3 | — |
| `createDoc` | 文書作成 | 同上 | **操作 ID `g<epoch>.<dbId>.<識別>`**（形式・DB・世代）を tx 内で検査 | 同上 | 同上＋strictKeys | project/task/agent/links | 版行の長さ（事前）・`overCapacity` | 単一 tx。docs/revisions/links/events/opResults/counters | 同一 DB・同一世代の再送は `replayed`。入力違いは `op_conflict` | 全巻き戻し | HE01 GE01-03 HV01 HL01 PB4 | 識別部分の一意性は呼び出し側 |
| `reviseDoc` | 版の追加 | 同上 | 同上 | 同上 | 同上 | 基底版・links | 同上 | 単一 tx | 同上 | 同上 | HE01 FC03b | 同上 |
| `approve` / `revoke` | 承認イベント | 同上 | 同上 | 同上 | 主キー | 版・ハッシュ・承認畳み込み | 同上 | 単一 tx | 同上 | 同上 | HE01 GT2g | 同上 |
| `saveDraft` | 下書き保存 | 同上 | **セッション ID `s<epoch>.<dbId>.<識別>`**（形式・DB・世代）＋endedDrafts | 同上 | 空でない文字列（数値は `bad_input`）・値検査 | 基底版の実在 | `overCapacity`（減量可） | 単一 tx | 同一セッションは上書き | 全巻き戻し | HD01 PB4 EH04a | — |
| `endDraft` | 下書き終了 | 同上 | 同上 | 同上 | 同上 | — | `overCapacity` | 単一 tx。endedDrafts 追加 | 終了済みは `session_ended` | 全巻き戻し | HD01 PB4 | — |
| `deleteDocFull` | 完全削除 | 同上 | epoch＋確認番号 | 同上 | — | 被参照・承認の拒否（S-02） | 墓標長・`overCapacity` | 単一 tx。墓標・イベント | — | 全巻き戻し | GC02 | — |
| `importV01` | 旧版取り込み | 同上（空の DB のみ） | `ctx.epoch`・`guard` | 同上 | 厳密 JSON＋`valueProblem`。**長い ID は互換保持（S-04）** | **`verifySnapshot` による独立検査（旧版パーサの結果を信頼しない）** | `recordTooLarge`・`writeLimit` | 単一 tx | 同じスナップショットは `already_imported` | 全巻き戻し | HR01 HL01 FC08 | 旧版パーサの有効性はテスト環境の oracle に依存 |
| `applyRestore` | 現地復元 | 同上 | リース・確認番号・epoch。**新 epoch を確立（`dbId` は維持）** | 同上 | `validateBackup`（値・主キー・epoch 形式） | `verifySnapshot` | 封印の再検査・復元イベント追加後の総量 | 単一 tx。**既存行を書き換えない**。追加は復元イベント 1 行のみ。endedDrafts は現在の記録を保全 | 同じ確認番号は 1 回 | 全巻き戻し | HC01 HD01 GE02 GRC01 | 復元は置換。復元前の操作結果は履歴に残らない（世代で拒否） |
| `restoreIntoFresh` | 隔離復元 | 新しい隔離 DB | **新しい `dbId`・新 epoch**（バックアップの識別を持ち込まない） | 名前確保→作成→検証→公開。内部名は拒否 | 同上 | 同上 | 同上＋予算（複製前） | 3 段。失敗時は所有者トークンで回収 | 同名は `target_exists` | 失敗時は回収。既存 DB 不変 | HE01 HB01 HN01 GRC01 | — |
| `openDb` | DB を開く | 論理名 | — | **`claimPlain`（原子的な確保）**。内部名・退役名は拒否 | — | — | — | カタログ tx | — | — | HN01 GN01 | 確保の無い旧環境の DB は初回 open で確保 |
| `createIsolated` / `reclaim*` / `sweepGarbage` | 隔離領域の作成・回収 | 隔離 DB | — | `claim`→DB 作成→`unclaim`/`release`、所有者トークン・観測物理名・期限 | — | — | — | カタログ tx と物理 DB は別 tx（補償処理） | — | 後継世代に触れない | HN01 HN02 FC05-07 EH06 | — |
| `physical.openPhysical` / `physical.deleteDb` | 低水準 | 物理名 | — | **自身がカタログを検査**（open: 確保済みのみ。delete: garbage のみ）。`store`/`backup` から再公開しない | — | — | — | — | — | 生きている DB は削除不可 | HN02 | 同一オリジンの直接 IDB 操作は範囲外 |

## B. 読み取り・内部
| API | 内容 | 世代 | 備考 |
|---|---|---|---|
| `Repo.opResult` | 過去結果の照会 | 世代検査なし（読み取り専用。永続状態を変えない） | HE01 で書き込みなしを確認 |
| `Repo.newOpId` / `newSessionId` | 現在の DB 固有 ID・世代を含む ID の発行 | 現在の `state` | 識別部分の既定は UUID |
| `exportBackup` | 出力 | header に `epoch`（任意項目）。`dbId` は出力しない | HB01 |
| `validateBackup` / `validateBackupBytes` | 検証 | — | 大きさ・予算は複製・Blob の前。UTF-8 は `utf8Bytes`（中間バッファなし） |
| `testOnly` / `measurement` | 試験専用 | — | 通常入口は全封印を再検査（GS01）。製品ビルドからの除外は本実装前の課題 |

## Phase 2B-0I による更新

- ID は空でない文字列だけを受理（`isId` / `isOptId`）。新規の通常 ID は 256 バイト、`documents.id` は 256、内部派生 ID は 512 バイトまで。旧版 4 種の既存長 ID は維持（詳細は `storage-id-contract.md`）。
- 現地復元の新 epoch は `現在 + 1`、隔離復元は `2`。`header.epoch` と行の epoch は履歴としてのみ扱い、この DB の dbId を名乗る未来世代の履歴は `future_generation` で拒否（`storage-history-contract.md`）。
- 現地復元は現在の終了記録を常に保持する。下書きと終了記録の併存は、下書きが履歴の場合のみ。
- 全書き込み入口の異常入力は `storage-invalid-input-matrix.md` に一覧。
- 容量契約（16MiB・128MiB 予算・方式 C）は変更なし。

## Phase 2B-0J 更新

- `applyRestore` に最終保存状態検査を追加（行長・履歴整合）。`createDoc` の採番行書き込みを `osz` に変更。他の API の契約は変更なし。同種の穴の調査は `storage-restore-invariant-matrix.md`。
