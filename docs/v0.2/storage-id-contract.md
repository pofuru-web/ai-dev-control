# 保存基盤 ID 契約（Phase 2B-0I・I-01/I-02）

試作（tools/prototype/phase-2b0）の ID 項目の型・空値・長さ・派生規則を 1 か所にまとめる。実装は lib/store.mjs（isId / isOptId / MAX_ID_BYTES / MAX_DOC_ID_BYTES / MAX_DERIVED_ID_BYTES / verifySnapshot）。
真偽（truthy/falsy）で ID の有効性を決めない。必須 ID は空でない文字列、任意参照は null・省略・空でない文字列だけを許す（`''`・`0`・`false`・数値・配列・オブジェクトは「欠落」ではなく不正）。

## 1. ID 項目一覧

| 項目 | 型・必須性 | 最大長（UTF-8） | 生成元 | 保存時の検査 | 復元・検証時の検査 |
|---|---|---|---|---|---|
| projects / agents / tasks / workSessions の `id`（旧版由来の互換 ID） | 空でない文字列・必須 | 新規 256。既存（旧版由来）は上限なし（行 8MiB まで。S-04） | 呼び出し側 | `putEntity`: 新規は 256 超を `id_too_long`。既存の長い ID の更新は可 | `key_invalid`（型）。長さは制限しない |
| tasks.projectId / assigneeAgentId | projectId 必須・assignee 任意 | 同上 | 参照 | `bad_input`（型）→ `project_missing` / `reference_missing` | `ref_type_invalid`・`task_project_missing`・`task_assignee_missing` |
| workSessions.projectId / agentId / taskId | projectId・agentId 必須、taskId 任意 | 同上 | 参照 | 同上＋`task_project_mismatch` | `ref_type_invalid`・`worksession_ref` |
| documents.id | 空でない文字列・必須 | 256 | `doc_` + 操作 ID の識別部分（操作 ID は 256 以内なので生成物は必ず収まる） | `createDoc`: 256 超は `id_too_long` | `id_too_long`（257 以上を拒否） |
| documents.projectId / taskId / authorAgentId | projectId 必須・他は任意 | 参照 | 参照 | `bad_input`（型）→ `project_missing` / `task_mismatch` / `agent_missing` | `ref_type_invalid`・`doc_*_missing` |
| revisions | 複合キー `[docId, revNo]` | docId 256 | 文書 | 型検査 | `revision_orphan` など |
| 承認 `approvals.id` | 文字列・必須 | 512 | `ap_` + 識別部分 | 派生行の行長検査（`osz`） | `id_too_long`（512）・`key_invalid` |
| イベント `events.id` | 文字列・必須 | 512 | `ev_` + 識別部分、`evdel/<docId>`、`evrestore/<epoch>/<seq>[/<n>]` | `osz` | `id_too_long`・`key_invalid` |
| リンク `links.id` | 文字列・必須 | 512 | `<docId>:<revNo>:<連番>` | `osz` | 同上 |
| 下書き `drafts.id`（セッション ID） | 文字列・必須 | 新規 256（`saveDraft`）。復元で取り込む旧世代は 512 まで | `s<世代>.<dbId>.<識別部分>`（`newSessionId`） | 型・形式・DB・世代の検査 | `id_too_long`（512）・`ref_type_invalid`（docId） |
| 終了記録 `endedDrafts.id` | 文字列・必須 | 512 | セッション ID | 型検査 | `key_invalid` |
| 操作 ID `opResults.opId` | 文字列・必須 | 新規 256。履歴は 512 | `g<世代>.<dbId>.<識別部分>`（`newOpId`） | 形式・DB・世代の検査 | `opresult_shape`・`id_too_long` |
| `templates.id`・`counters.key` | 文字列・必須 | 上限なし（旧版互換。`counters.key` は `docSeq:<projectId>`） | 内部 | — | `key_invalid`（型）。長さは行 8MiB まで（I-L08: 設計課題として残す） |
| DB 識別子 `dbId` | 小文字 UUID | 36 | `crypto.randomUUID()`（作成時に 1 回） | — | 操作 ID・セッション ID の正規形は小文字のみ（I-05） |
| 論理 DB 名 | 空でない文字列。`adc-catalog` は予約 | — | 利用側 | `validLogical`（`openDb`・`createIsolated`・`catalog.claim`・`claimPlain`） | — |
| 物理 DB 名 | 論理名、または `<論理名>~<UUID>`（内部専用） | — | 内部 | 確保（claim）の前に作らない | — |

## 2. 派生 ID の有界化（I-02・I-M01・I-M02）

- 方式: 派生 ID は「元の ID（上限あり）＋固定長の接頭辞・数値」だけで作り、元の長さに比例して無制限に伸びる方式（連結の繰り返し）を持たない。ID の変換・切り詰め・ハッシュ化はしない（既存 ID は変更しない）。
- 理論上の最大長:
  - `documents.id` = `doc_` + 識別部分。操作 ID（`g<世代>.<dbId 36>.<識別部分>`）は 256 以内 → 識別部分は最大 約 215 → `doc_`込みで約 220（256 以内。実測 220）。
  - `evdel/<docId>` = 6 + 256 = 262（最大）。
  - リンク ID = `<docId>:<revNo 最大 16 桁>:<連番 最大 16 桁>` ≤ 256 + 2 + 32 = 290。
  - `ev_` / `ap_` + 識別部分 ≤ 約 219〜226（実測）。
  - `evrestore/<epoch>/<changeSeq>` ≤ 11 + 16 + 1 + 16 = 44。衝突時は末尾に `/<n>`（n ≤ 64、最大 3 文字）を足すだけ（最大 約 48）。候補が尽きたら復元全体を `event_id_unavailable` で拒否する（既存行を上書きしない）。
- 以上より、内部生成 ID の最大は約 290 バイトで、復元側の上限 512 に 200 バイト以上の余裕がある。512 バイト上限は、旧形式のバックアップに含まれる内部生成 ID（旧実装の最大長）を不必要に拒否しないための余裕であり、生成物が 512 に近づくことはない。
- 旧版由来の長い ID（S-04）は、projects / agents / tasks / workSessions の主キー・参照にのみ許す。文書 ID を 256 バイトに制限しても、旧版由来の ID は短縮・変更されない（文書 ID は新保存基盤が生成するもので、旧版由来ではない）。
- 試験: IB01（最大長の往復・257/512 バイトの文書 ID の拒否・拒否時の不変）・IB02（evrestore の有界性）・HI01・HL01・PB5。

## 3. 試験への対応

IA01（全入口の型・空値検査）・IA02（復元側）・IE01（DB 識別子の正規形）・PB5（異常入力の独立モデル）。
