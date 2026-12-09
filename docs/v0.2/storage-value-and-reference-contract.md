# 保存基盤: 参照整合性と保存値の契約（Phase 2B-0G・FR-H03 / INV-G04・G05）

## A. 参照整合性（実在のストアのみ）
14 可搬ストアの参照（`verifySnapshot` が復元・検証で、各書き込み API が保存時に、同じ意味で検査する）:

| 参照元 | 参照先 | 必須 | 保存時の検査 | 削除側の制約 | 検証（復元・検証入口） |
|---|---|---|---|---|---|
| tasks.projectId | projects | 必須 | putEntity `project_missing` | projects 削除は参照があれば拒否 | `task_project_missing` |
| **tasks.assigneeAgentId** | agents | 任意（null 可） | putEntity `reference_missing`（**今回追加**） | agents 削除は参照中なら `referenced_by_tasks`（**今回追加**。自動解除・連鎖削除はしない） | `task_assignee_missing`（**今回追加**） |
| workSessions.projectId/agentId/taskId | projects/agents/tasks | project・agent 必須 | `reference_missing`・`task_project_mismatch` | 参照中は削除拒否 | `worksession_ref`・`worksession_task_mismatch` |
| documents.projectId/taskId/authorAgentId | projects/tasks/agents | project 必須 | createDoc `project_missing`・`task_mismatch`・`agent_missing` | 参照中は削除拒否（`referenced_by_documents`/`referenced`） | `doc_*` |
| revisions.docId | documents | 必須 | 作成は文書と同一 tx | 完全削除は墓標化（S-02 で被参照版は拒否） | `revision_gap` ほか |
| links.targetDocId/targetRevNo | revisions | 必須 | `link_target_missing`・`link_target_not_older` | 被参照版の完全削除は拒否（S-02） | `link_*` |
| approvals.docId/revNo | revisions | 必須 | 承認は版の存在・ハッシュ照合 | 承認がある文書の完全削除は force 必須 | 承認の畳み込み検査 |
| drafts.docId/baseRevNo | documents/revisions | docId は任意 | `draft_base_invalid`・`doc_deleted` | 完全削除は下書きを終了 | `draft_*`（履歴参照規則 EH04b/c） |
| events・opResults・counters・endedDrafts・templates | 履歴 | — | 生成は書き込みと同一 tx | 削除しない（履歴） | seq 範囲・墓標の検査 |

未実装・対象外: `templates` に対する書き込み API は試作の lib に存在しない（検査対象外。推測でストアや規則を追加していない）。
履歴上の参照（過去の承認・墓標の `referencedBy`）と、現在有効な参照（削除されていない文書・存在するエージェント）は区別して検査する。

## B. 保存値の契約（`store.valueProblem`、`freezeInput` が全書き込み API の入力確定時に適用）
- 拒否（`bad_input`）: `Infinity`・`-Infinity`・`NaN`・`-0`・`undefined`・`BigInt`・関数・Symbol・Date/Map/Set など非 plain オブジェクト・疎配列・循環参照・Symbol キー。JSON で別の値（`null`・`0` 等）へ黙って変わるため。
- 保持（往復で同値）: 有限の数（安全整数範囲外も含む）、日本語・絵文字・JSON エスケープ文字・空文字・`null`・入れ子・孤立サロゲート（`JSON.stringify` が整形式でエスケープし往復する）。
- 検査は入力の確定時（最初の非同期境界の前）に行い、検査した複製だけを保存する。呼び出し元の事後変更は保存内容に影響しない。
- 重要なデータ型仕様の変更ではない（既存の承認済みデータモデルに Infinity 等の表現は無い）。`-0` の扱いは保守的に拒否側へ倒した。

## C. 通っていない入口（正直な記録）
- `migrate.importV01`・`buildCompatFile` は旧版の JSON 文字列から読むため、`valueProblem` を通らない（JSON 由来なので Infinity 等は構造上存在しない）。`-0` は JSON の `-0` を `JSON.parse` が `-0` として返し得るが、旧版パーサ経由であり本フェーズでは調査にとどめる（残存事項 C）。
- 復元（`applyRestore`・`restoreIntoFresh`）の入力は NDJSON 由来なので同様。

## 試験
GR01、GV01（拒否 12 種 × 3 API・往復 14 ストア同値）、PB3（k4〜k7）、既存 EC03/EH04b。
