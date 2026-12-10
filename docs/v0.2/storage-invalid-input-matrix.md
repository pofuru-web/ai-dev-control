# 異常入力の分類と全書き込み入口の対応表（Phase 2B-0I・I-07）

既存の試験（Phase 2B-0H 時点の 126 件と PB1〜PB4）は正常な入力しか生成せず、falsy な `docId`（I-H01）を検出できなかった。ここでは入力を分類（V01〜V20）し、実際の公開書き込み入口との対応と、それを検査する試験を示す。
全組み合わせの機械的な総当たりは求めない。共通検査関数（isId / isOptId / valueProblem / verifySnapshot）の存在だけで各入口への適用を証明したとみなさず、入口ごとに試験で確認する。

## 1. 入力分類

| 分類 | 内容 | 主な試験 |
|---|---|---|
| V01 | 必須項目の欠落 | IA01（`undefined` の必須項目）、PB5 |
| V02 | null・undefined | IA01（任意参照の null/省略は受理・必須は拒否）、PB5 |
| V03 | 空文字・空配列・空オブジェクト | IA01・IA02・PB5 |
| V04 | 数値 0・false 等の falsy | IA01・IA02・PB5（I-H01 の本体） |
| V05 | 期待する型と異なる値（数値・真偽・配列・オブジェクト） | IA01・IA02・PB5 |
| V06 | 存在しない参照先 | IA01（既存契約）・PB5（`ghost`） |
| V07 | 別プロジェクト・別 DB への不正参照 | HE01・PB4・既存の `task_mismatch` 系 |
| V08 | ID 長の境界（256・257・512） | IB01・HI01・HL01 |
| V09 | 不正 Unicode・孤立サロゲート | IA01・PB5（`a\uD800b`）、HV01 |
| V10 | Infinity・NaN・-0・安全整数超 | HV01（値契約）、ID01（header.epoch） |
| V11 | BigInt・Date・Map・Set・非 plain | HV01（既存） |
| V12 | 疎配列・配列追加プロパティ・循環・深い入れ子 | HV01・IL01（深さ上限 200） |
| V13 | 主キーとレコード内容の不一致 | IA02（opResults 主キー）、HR01 |
| V14 | 旧世代・別 DB・不正形式の操作 ID | HE01・IE01・ID01・PB4 |
| V15 | 終了済みセッション | HD01・IC01・IE01・PB4 |
| V16 | 行長・総量・処理予算の境界 | HC01・GC01・FC01〜FC03・GB01 |
| V17 | 入力複製前後・非同期処理中の入力変更 | GR01・GV01（既存。`freezeInput` で最初の非同期境界の前に確定） |
| V18 | 派生レコード生成時の不正状態 | IB01・IB02（最大長・衝突） |
| V19 | 履歴と現在データの衝突 | IC01・GE02・ID01 |
| V20 | 正当な互換データ（過剰拒否の防止） | IG01・IA01（ok 群）・HL01・HB01 |

## 2. 全書き込み入口

| 入口 | ID/参照の型・空値 | 保存値 | 主キー | 世代・DB 識別子 | 派生 ID・行長 | 拒否時の不変 | 試験 |
|---|---|---|---|---|---|---|---|
| `putEntity`（projects/agents/tasks/workSessions） | isId / isOptId | `freezeInput`・行長 | id 空でない文字列 | managedRevision・epoch | 行長 | 全ストア不変 | IA01・PB5・HL01 |
| `deleteEntity` | 型（id 空でない文字列） | — | — | 同上 | — | 同上 | IA01 周辺・既存 |
| 管理データの移動（タスク所属変更） | `putEntity` と共通 | — | — | — | — | 同上 | 既存 |
| `createDoc` | projectId 必須・taskId/authorAgentId 任意・links の形 | `freezeInput` | docId=`doc_`+識別部分（256 以内） | opId の形式・DB・世代 | `osz`（行長） | 全ストア不変 | IA01・IB01・PB5 |
| `reviseDoc` | docId 必須・links の形 | 同上 | — | 同上 | `osz` | 同上 | IA01・IB01・PB5 |
| `approve` / `revoke` | docId・approvalId（revoke は必須） | — | — | 同上 | `osz` | 同上 | IA01・IB01 |
| リンク作成 | `createDoc`/`reviseDoc` の links（kind・targetDocId・targetRevNo） | — | link id=`<docId>:<rev>:<i>` | — | `osz` | 同上 | IA01・IB01 |
| `saveDraft` | sessionId・docId（null/省略/空でない文字列）・title/body 文字列 | `freezeInput` | sessionId | セッション ID の形式・DB・世代・終了記録 | 行長 | 同上 | IA01・IC01・IE01・PB4・PB5 |
| `endDraft` | sessionId | — | — | 同上（旧世代の自 DB セッションは終了可） | — | 同上 | IA01・IC01・IE01・PB5 |
| `deleteDocFull` | docId・確認番号 | — | — | 確認番号（epoch・changeSeq・draftSeq） | `evdel/<docId>`（≤262） | 同上 | IA01・IB01 |
| `importV01`（旧版取り込み） | 検証済み複製・主キー重複を拒否（I-L07） | `valueProblem`・行長 | 種別ごとの id | epoch・managedRevision | — | 同上 | HR01・既存・IG01（往復） |
| 現地復元（`applyRestore`） | `verifySnapshot`（ref_type_invalid・opresult_shape・id_too_long） | 検証後の封印 | 全ストア | 実行世代=現在+1・未来世代の拒否・終了記録の保全 | evrestore（有界） | 全ストア不変 | IC01・ID01・IB02・HV01・PB4・PB5 |
| 新規隔離復元（`restoreIntoFresh`） | 同上 | 同上 | 同上 | 新しい DB 固有 ID・実行世代=初期値+1 | — | 回収（未公開のまま） | IG01・IB01・ID01 |
| 名前確保・回収 | `validLogical`（予約名・空・非文字列） | — | — | — | — | 確保だけを取り下げる | IL01・HN01・HN02 |
| 測定専用書き込み | 通常入口で封印を再検査 | — | — | — | — | — | GB01・HM01（適用対象外: 測定専用） |
| 操作結果・終了記録・復元イベントの生成 | 内部（呼び出し側の入力ではない） | 行長（`osz`） | 派生 ID の有界化 | 世代 | `osz` | 全体で abort | IB01・IB02・IC01 |

## 3. 適用対象外

- V11・V17 の個別の入口別試験は、既存の `freezeInput` / `valueProblem` の試験（HV01・GR01・GV01）で共通に検査している。今回は共通部分の変更（深さ上限）だけ追加した（IL01）。
- 測定専用書き込み（`measurement`・`testOnly`）は通常入口ではなく、製品ビルドから除外する本実装前の設計課題（I-L11）。
