# 保存基盤 ID 契約（Phase 2B-0I・I-01/I-02）

試作（tools/prototype/phase-2b0）の ID 項目の型・空値・長さ・派生規則を 1 か所にまとめる。実装は lib/store.mjs（isId / isOptId / MAX_ID_BYTES / MAX_DOC_ID_BYTES / MAX_DERIVED_ID_BYTES / verifySnapshot）。
真偽（truthy/falsy）で ID の有効性を決めない。必須 ID は空でない文字列、任意参照は null・省略・空でない文字列だけを許す（`''`・`0`・`false`・数値・配列・オブジェクトは「欠落」ではなく不正）。

## 1. ID 項目一覧

| 項目 | 型・必須性 | 最大長（UTF-8） | 生成元 | 保存時の検査 | 復元・検証時の検査 |
|---|---|---|---|---|---|
| projects / agents / tasks / workSessions の `id`（旧版由来の互換 ID） | 空でない文字列・必須 | 新規 256。既存（旧版由来）は上限なし（行 8MiB まで。S-04） | 呼び出し側 | `putEntity`: 新規は 256 超を `id_too_long`。既存の長い ID の更新は可 | `key_invalid`（型）。長さは制限しない |
| tasks.projectId / assigneeAgentId | projectId 必須・assignee 任意 | 同上 | 参照 | `bad_input`（型）→ `project_missing` / `reference_missing` | `ref_type_invalid`・`task_project_missing`・`task_assignee_missing` |
| workSessions.projectId / agentId / taskId | projectId・agentId 必須、taskId 任意 | 同上 | 参照 | 同上＋`task_project_mismatch` | `ref_type_invalid`・`worksession_ref` |
| documents.id | 空でない文字列・必須 | **新規生成 256／復元・検証が受理する既存 ID は 260（IC-03）** | 現行: `doc_` + 操作 ID の識別部分（実測最大 220）。過去の試作（faa25f5）: `doc_` + 操作 ID 全体（操作 ID は 256 以内なので最大 4 + 256 = 260） | `createDoc`: 256 超は `id_too_long` | `id_too_long`（261 以上を拒否。257〜260 の正当な既存 ID は受理）。IB01 |
| documents.projectId / taskId / authorAgentId | projectId 必須・他は任意 | 参照 | 参照 | `bad_input`（型）→ `project_missing` / `task_mismatch` / `agent_missing` | `ref_type_invalid`・`doc_*_missing` |
| revisions | 複合キー `[docId, revNo]` | docId 260（復元）| 文書 | 型検査 | `revision_orphan` など |
| 承認 `approvals.id` | 文字列・必須 | 512 | `ap_` + 識別部分 | 派生行の行長検査（`osz`） | `id_too_long`（512）・`key_invalid` |
| イベント `events.id` | 文字列・必須 | 512 | `ev_` + 識別部分、`evdel/<docId>`、`evrestore/<epoch>/<seq>[/<n>]` | `osz` | `id_too_long`・`key_invalid` |
| リンク `links.id` | 文字列・必須 | 512 | `<docId>:<revNo>:<連番>` | `osz` | 同上 |
| 下書き `drafts.id`（セッション ID） | 文字列・必須 | 新規 256（`saveDraft`）。復元で取り込む世代つき形式は 512 まで。**形式外の旧セッション ID は上限なし（行 8MiB・総容量の範囲。限定互換・書き込み資格なし）** | `s<世代>.<dbId>.<識別部分>`（`newSessionId`） | 型・形式・DB・世代の検査 | `id_too_long`（512）・`ref_type_invalid`（docId） |
| 終了記録 `endedDrafts.id` | 文字列・必須 | 512（形式外の旧セッション ID は上限なし。限定互換） | セッション ID | 型検査 | `key_invalid` |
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
- 以上より、内部生成 ID の最大は約 290（既存 260 バイトの文書 ID を含めても 294）バイトで、復元側の上限 512 に 200 バイト以上の余裕がある。512 バイト上限は、旧形式のバックアップに含まれる内部生成 ID（旧実装の最大長）を不必要に拒否しないための余裕であり、生成物が 512 に近づくことはない。
- 旧版由来の長い ID（S-04）は、projects / agents / tasks / workSessions の主キー・参照にのみ許す。文書 ID は旧版（v0.1）由来ではなく試作の保存基盤が生成するが、過去の試作（faa25f5）は 'doc_' + 操作 ID 全体（最大 260 バイト）を文書 ID にしていた。家主承認（2026-12-10 追加完了）により「新規生成 256」と「既存データの受理上限」を区別し、復元・検証は 260 まで受理する（IC-03）。短縮・変換・再採番はしない。
- 試験: IB01（最大長の往復・257/512 バイトの文書 ID の拒否・拒否時の不変）・IB02（evrestore の有界性）・HI01・HL01・PB5。

## 3. 試験への対応

IA01（全入口の型・空値検査）・IA02（復元側）・IE01（DB 識別子の正規形）・PB5（異常入力の独立モデル）。


## 2.1 派生 ID 全種類の最大長対応表（IC-04）

固定部分: 操作 ID `g<epoch ≤16 桁>.<dbId 36>.<識別部分>` の接頭辞は最小 40・最大 55 バイト。操作 ID 全体は新規 256 以内。

| 種類 | 生成関数・呼び出し元 | 入力 | 固定部分 | 可変部分の最大 | 理論最大（UTF-8） | 衝突回避 | 512 との関係 | 試験 |
|---|---|---|---|---|---|---|---|---|
| 文書 ID（現行） | `createDoc` | 操作 ID の識別部分 | `doc_` 4 | 識別部分 ≤ 216 | 220 | 同じ識別部分は主キー衝突で拒否 | 余裕 292 | IB01・IJ03 |
| 文書 ID（過去の試作） | 過去の `createDoc`（faa25f5） | 操作 ID 全体 | `doc_` 4 | 256 | 260（受理上限） | 同上 | 余裕 252 | IB01 |
| 版（複合キー） | `createDoc`・`reviseDoc` | `[docId, revNo]` | — | revNo ≤ 16 桁 | 文字列 ID ではない（キーは docId を含む JSON 配列） | `(docId, revNo)` 重複は拒否 | 対象外（docId ≤ 260） | HI01・IJ03 |
| 承認 ID | `approve` | 識別部分 | `ap_` 3 | ≤ 216 | 219 | 主キー衝突で拒否 | 余裕 293 | IJ03 |
| イベント ID | `createDoc`・`reviseDoc`・`approve` | 識別部分 | `ev_` 3 | ≤ 216 | 219（実測 219。IB01 の events 最大 226 は下の完全削除イベント） | 主キー衝突で拒否 | 余裕 286 以上 | IB01・IJ03 |
| 完全削除イベント | `deleteDocFull` | docId | `evdel/` 6 | ≤ 260 | 266（現行の文書 ID では実測 226） | docId ごとに 1 件 | 余裕 246 | IJ03 |
| 復元イベント | `applyRestore` | epoch・changeSeq | `evrestore/` 10 + `/` 2 | 数値 ≤ 16 桁 ×2 ＋ `/<n>`（n ≤ 64: 3 文字） | 約 48 | 末尾の番号（最大 64 回。尽きたら `event_id_unavailable` で全体拒否） | 余裕 460 以上 | IB02・IJ03 |
| リンク ID | `createDoc`・`reviseDoc` | docId・revNo・連番 | `:` ×2 | revNo ≤ 16・連番 ≤ 16 | 294 | `(docId, revNo, 連番)` で一意 | 余裕 218 | IJ03 |
| 下書き ID（セッション） | `saveDraft` | 新規セッション ID | — | 新規 ≤ 256（取り込み履歴は、世代つき形式は 512 まで・形式外の旧 ID は限定互換） | 256 / 512 | 同じ ID は同じ下書き（上書き） | 受理上限が 512 | IA01・IJ03 |
| 終了記録 ID | `endDraft` | セッション ID | — | 同上 | 256 / 512 | 同じ ID の再終了は冪等 | 同上 | IC01・IJ03 |
| 操作結果 ID | 各書き込み | 操作 ID | — | 新規 ≤ 256（履歴は 512 まで） | 256 / 512 | 同一操作 ID の再送は照合 | 同上 | IA02・IJ03 |
| 墓標（tombstone） | `deleteDocFull` | 文書行の内部 | — | 文書 ID を再利用（別の ID を作らない） | docId と同じ | — | 対象外 | HI01 |

元の ID の長さに比例して無制限に伸びる派生はない（接頭辞・数値・有界な番号だけを付ける。ハッシュ化や切り詰めはしない）。内部生成 ID の 512 バイト条件は、理論最大（最大 294）と実測の双方で確認した。**512 バイト条件付き承認の最終成立は Codex の独立確認後**（本書では成立を宣言しない）。

## Phase 2B-0J 更新（IR-M01・IR-M02）

- **既存の文書 ID の受理上限（暫定的な実装状態。正式な互換性上限としては承認されていない）**: 260 バイトの一律拒否をやめ、**478 バイト**（`MAX_LEGACY_DOC_ID_BYTES = 512 - 34`。リンク ID `<docId>:<revNo>:<連番>` が 512 以内に収まる最大）までを受理する。これは長さ方針の変更ではなく「512 バイト条件を緩めない」ことの帰結である。新規生成の文書 ID は従来どおり 256 バイト以内（`createDoc` のみ）。
- 2B-0b〜2B-0E の試作は操作 ID をそのまま文書 ID にしており（長さ無制限）、260 は正当な既存 ID の上限ではなかった（git 履歴で確認。`storage-legacy-document-id-compatibility.md`）。
- **479 バイト以上は保留**: 互換範囲と対応案は `storage-legacy-document-id-compatibility.md` §3〜4 で整理し、Codex の独立評価の対象。受理するには派生 ID を 512 条件の対象外にする等の契約変更が要り、家主判断が必要。現状は全体拒否（全ストア不変）。ID の切り詰め・変換はしない。
- **採番キー `docSeq:`+プロジェクト ID**: 固定 +7 バイト（反復で伸びない）。派生 ID の 512 条件の対象外（`DERIVED_ID_KEYS` に含めない）。`'docSeq:'`+元 ID（元 ID＋固定 7 バイト）の個別契約は**条件付き承認**（有界性・衝突防止・容量・往復安全性の独立確認が条件。成立宣言なし）。詳細は `storage-counter-key-contract-proposal.md`。607 バイトを上限として採用しない。リンク ID・`evdel/` の 512 例外は未承認。
- 512 バイト条件の**最終成立は保留**（Codex の独立確認後）。


## Phase 2B-0K 更新（JR-02）

- 既存の文書 ID の受理上限（478）は**廃止**（正式な上限ではなかった）。既存の文書 ID は、型・形式・参照整合・行サイズ・総容量・予算の既存契約の範囲で受理する。新規の文書 ID は 256 バイト、通常の新規内部 ID は 512 バイトのまま。
- 派生 ID の限定契約（承認済み）: リンク ID は元の文書 ID＋最大 34 バイト、`evdel/<docId>` は元の ID＋6 バイト。構造が一致するものだけが対象（`derivedIdLimit`）。`'docSeq:'`＋元のプロジェクト ID（＋固定 7 バイト）は正式承認。いずれも切り詰め・ハッシュ化・再採番はしない。
- 承認範囲外（文書 ID がおよそ 514 バイト以上で作成操作 ID が 512 を超えるもの、承認操作 ID が長いことによる承認 ID の超過）は従来どおり拒否し、家主判断へ保留（`storage-legacy-document-id-compatibility.md` の残存事項）。
- 512 バイト条件の最終成立・技術試作の終了・正式採用は、独立確認（Codex 2B-0KR）の後に決める（本書では宣言しない）。

## Phase 2B-0K 追加更新（旧操作 ID 由来の ID の限定互換契約・家主追加承認）

- **新規生成 ID と正当な既存 ID の契約の分離**:
  | 区分 | 新規生成 | 正当な既存（旧版で生成） |
  |---|---|---|
  | 文書 ID | 256 バイト（`doc_`＋識別部分） | 型・形式・参照整合・行・容量の既存契約（長さ上限なし） |
  | 操作 ID | 256 バイト・世代つき形式 | 旧形式の操作結果 ID は履歴として保存（実行資格なし）。長さは行・容量が有界 |
  | `ev_`・`ap_` | 通常の内部 ID（512） | 旧生成規則と相互一致するものだけ「元の操作 ID＋3」まで |
  | リンク・`evdel/`・`docSeq:` | 通常（512） | 承認済みの限定契約（＋34・＋6・＋7） |
  | 下書き・終了記録のセッション ID | 256・世代つき | **未承認（512 で拒否のまま）。家主判断待ち** |
- 実装は `lib/store.mjs` の `legacyOpIndex`・`derivedIdLimit`。接頭辞・長さだけでは判定しない。世代つき操作 ID には例外を与えない。詳細・実測は `storage-legacy-id-generation-survey.md`。
- 新規 ID の 256・通常の新規内部 ID の 512・16MiB／15.75MiB／256KiB／8MiB／128MiB／方式 C は不変。

## 旧セッション ID の限定互換（Phase 2B-0K 最終残件・家主承認 案 A）
`drafts.id`・`endedDrafts.id` のうち、世代つきセッション ID の形式（`s<世代>.<UUID>.<接尾辞>`）に一致しない文字列は、旧試作（2B-0b〜0E）が出力した旧セッション ID として、512 バイトを超えても型・参照整合・行 8MiB・総容量・処理予算の範囲で保全する。書き込み資格は与えない（保存拒否・終了済みの復活なし）。既存の下書きの終了のみ可（ID 不変・原子的・容量検査）。形式に一致する 513 バイト以上は拒否。他の ID 種別へは広げない。詳細は `storage-legacy-id-generation-survey.md` §5。試験 KD01〜KD04。
