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
