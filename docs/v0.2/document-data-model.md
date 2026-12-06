# v0.2 文書データモデル（Phase 2A-2 詳細設計）

状態: **設計案（家主の承認待ち）**。実装はしていません。決定の識別子（D-xx）は `detailed-design.md` の決定一覧に対応します。保存方式（D-01: IndexedDB）を前提にしています。前提が変わる場合は `storage-design.md` に従って本書を見直します。

## 1. 対象と用語
- 文書種別（6 種）: `instruction`（開発指示書）、`report`（開発報告書）、`review`（レビュー）、`fix_instruction`（修正指示書）、`acceptance`（受入確認書）、`handover`（開発引き継ぎ書）。
- 「独立レビュー指示書」は種別 `instruction` を、「不具合修正指示書」は種別 `fix_instruction` を、テンプレート（`templateRef`）で区別します（新しい種別は増やしません）。
- **改訂版（revision）**: 保存済みの内容の不変スナップショット。文書は複数の改訂版を持つ。
- **版固定リンク**: 関連文書への参照が、対象の特定の改訂版を指すこと。
- **承認**: 利用者が特定の改訂版に対して行う明示的な操作の記録。**既存のタスク承認（`Task.ownerApproved`）とは別物**で、保存場所・用語・画面を分ける（「文書承認」と「タスク承認」）。

## 2. 保存単位の決定（D-03）
| 単位 | 内容 | 可変性 |
|---|---|---|
| 文書ヘッダー（`documents`） | ID・所属・種別・番号・現行版番号・状態など。**本文を持たない** | 更新可（`version` で楽観的排他） |
| 改訂版（`revisions`） | タイトル・本文・Git 情報・ハッシュ・作成日時。**追加のみ（上書き・更新禁止）** | 不変 |
| リンク（`links`） | 起点の改訂版 → 対象の改訂版 | 追加のみ（取り消しは削除でなく無効化しない。下記） |
| 承認（`approvals`） | 承認・取り消しの**イベント** | 追加のみ |
| 下書き（`drafts`） | 未保存の編集内容（1 文書につき 1 件を上書き） | 可変・版ではない |

理由: 一覧画面はヘッダーだけを読めば足り（本文を読まない）、改訂版が不変なので他タブの保存で壊れず、承認・リンクが指す対象が後から変わらないため。測定（`technical-verification.md`）で、本文を同じレコードに埋め込む構成は一覧取得が大幅に遅くなることを確認した。

## 3. エンティティ定義（TypeScript 風の設計記述）
v0.1 のエンティティ（`Project` `Agent` `Task` `WorkSession`）は既存の形を維持し、下記の追加のみを行う（スキーマ v3）。

```ts
// ---- 既存エンティティへの追加（すべて任意または既定値あり。既存データは移行で補う）
interface Project   { /* 既存 */
  docSeq: number;                       // 文書番号の次の値。初期 1。移行時に 1
  handoverProfile?: {                   // 引き継ぎ書の元になる、利用者が書く文章（任意。未設定なら引き継ぎ書の該当節は空欄でプレビュー時に編集）
    environment?: string;               // 開発環境（Markdown）
    constraints?: string;               // 禁止事項・重要な制約（Markdown）
    notes?: string;                     // 引き継ぎメモ（Markdown）
  };
}
interface Agent     { /* 既存 */ archivedAt?: ISODate /* 削除の代わりにアーカイブ */ }
// Task / WorkSession は変更なし。Task.ownerApproved 等のタスク承認は従来どおり（文書承認とは無関係）

type DocType = 'instruction' | 'report' | 'review' | 'fix_instruction' | 'acceptance' | 'handover';
type DocStatus = 'active' | 'archived';

interface DevDocument {                 // store: documents（本文を持たない）
  id: Id;                               // 例: UUID。変更不可
  projectId: Id;                        // 必須。Project が存在すること
  taskId?: Id;                          // 任意。存在すれば Task.projectId === projectId
  docNo: number;                        // プロジェクト内の連番（1..）。作成時に原子的に採番。不変・再利用しない
  type: DocType;
  title: string;                        // 現行版のタイトルの複製（一覧用）。真の値は revisions
  status: DocStatus;                    // 削除は別（tombstone）
  currentRevisionNo: number;            // 最新の改訂版番号（= 改訂版の最大値）
  authorAgentId?: Id;                   // 作成者/担当エージェント。存在すること。Agent は作業時間と同様に削除不可（参照中）
  sensitive: boolean;                   // 機密扱い。既定 false
  templateRef?: { kind: 'standard' | 'user'; id: string; version: number };
  version: number;                      // 楽観的排他用（更新のたびに +1）
  createdAt: ISODate; updatedAt: ISODate;
  archivedAt?: ISODate;
  deletedAt?: ISODate;                  // 完全削除後の墓標（tombstone）。本文・改訂版は消えるが ID・番号・承認履歴は残る
  tombstone?: { type: DocType; lastTitle: string; deletedRevisionCount: number };
}

interface GitInfo {                     // 申告値（人が記録、または抽出候補を人が確認して確定）。承認の対象に含まれる（approval-and-hash-spec.md 3 章）
  repo?: string;                        // 'owner/name'（既存の検証規則）
  branch?: string;
  baseCommit?: string; headCommit?: string; // 7〜40 桁の 16 進（2A-2 の startHead / endHead と同じ意味）
  issueNumber?: number; prNumber?: number; prUrl?: string;
}

interface DocRevision {                 // store: revisions（追加のみ）
  docId: Id; revNo: number;             // 主キー [docId, revNo]。revNo は 1 から連続
  title: string;
  body: string;                         // Markdown。保存時に改行を LF に正規化済み
  git?: GitInfo;
  reviewOutcome?: 'approved' | 'changes_requested' | 'rejected' | 'info';   // type==='review' のとき
  acceptanceResult?: 'passed' | 'failed' | 'partial';                        // type==='acceptance' のとき
  contentHash: string; hashVersion: number;   // SHA-256（16 進 64 桁）。approval-and-hash-spec.md 4 章
  createdAt: ISODate;
  createdSeq: number;                   // 作成連番（meta.changeSeq）。順序は時計でなくこれで決める（R6）
  opId: string;                         // 保存操作の ID（再試行時の二重作成防止）
  note?: string;                        // 改訂メモ
  basedOnRevNo?: number;                // どの版を基に編集したか（競合時の分岐や「過去版から復元」で記録）
  restoredFromRevNo?: number;           // 「過去版から復元」で作った版のとき
  sizeChars: number;
}

type LinkKind = 'responds_to' | 'reviews' | 'requests_fix' | 'accepts' | 'supersedes' | 'related';
interface DocLink {                     // store: links（追加のみ。起点の改訂版と同じトランザクションで作成。後から追加しない）
  id: Id;
  docId: Id; revNo: number;             // 起点: どの改訂版が参照しているか
  targetDocId: Id; targetRevNo: number; // 対象: 参照先の改訂版を固定（すべての kind で必須）
  kind: LinkKind;
  createdSeq: number;
}

interface DocApprovalEvent {            // store: approvals（追加のみ。履歴そのもの）
  id: Id;
  docId: Id; revNo: number;
  kind: 'approve' | 'revoke';
  contentHash: string; hashVersion: number;   // その時点の改訂版のハッシュ（承認対象の固定）
  createdSeq: number; createdAt: ISODate;
  byLabel?: string; note?: string;
  revokesApprovalId?: Id;               // kind==='revoke' のとき、取り消す承認（同じ改訂版の未取り消しの approve）
}

interface UserTemplate {                // store: templates（標準テンプレートはコード内。ここには利用者独自のみ）
  id: Id;
  kind: 'template' | 'block';           // template: 文書のひな形 / block: 共通ブロック（`{{block:名前}}` で差し込む再利用文章。本文は利用者が定義）
  type?: DocType;                       // kind==='template' のとき必須
  name: string; body: string; version: number;
  baseStandardId?: string;              // 複製元の標準テンプレート
  createdAt: ISODate; updatedAt: ISODate; archivedAt?: ISODate;
}

interface Draft {                       // store: drafts（版ではない。編集セッションごと。transactions.md 5.1）
  id: string;                           // 編集セッション ID（エディタを開くたびの UUID）
  docId?: Id; baseRevNo?: number; title: string; body: string; git?: GitInfo; links?: unknown[]; updatedAt: ISODate; editorTabId: string;
}
```
`links` を「改訂版の起点」から張るため、報告書の改訂 2 は「指示書の改訂 2 に基づく」と、**時点を固定して**記録できる。後から指示書の改訂 3 が作られても、報告書側のリンクは動かない。

## 4. 不変条件と検証規則

> **Phase 2A-3 の注記**: 4.1（ハッシュ）は **`approval-and-hash-spec.md` が正**（対象項目の拡大、孤立サロゲートの拒否、テストベクトル）。`Project.docSeq` は **`counters` ストアへ分離**する案（`transactions.md` 1・5.2 章）に変更（`Project` の型の `docSeq` は旧設計）。`links` は**改訂版と同時に作成**し、後から追加しない（4.3 の「リンクの追加」は新しい改訂版の作成として行う）。
### 4.1 ハッシュ（D-07）
- 対象: 改訂版の**内容フィールド** `{ v:1, title, body, git, reviewOutcome, acceptanceResult }`（ID・番号・日時は含めない）。
- 正規化: 本文は保存前に改行を `\n` に統一（CRLF・CR → LF）、先頭の BOM を除去、**それ以外は変更しない**（空白・Unicode 正規化は行わない）。未設定の値は `null`、キーは辞書順、空白なしの JSON 文字列にする。
- 文字コード: UTF-8。計算: SHA-256、16 進小文字 64 桁。
- 計算のタイミング: ① 保存時（書き込みトランザクションを開く**前**に非同期で計算して改訂版に含める）、② 承認時（改訂版を読み直して再計算し、保存値と不一致なら承認を拒否）、③ バックアップ書き出し時・復元時（各改訂版を検証）、④ 整合性検査の実行時。
- 限界: ブラウザ内のデータは利用者自身が書き換えられるため、**改ざん防止ではなく、破損・転送ミスの検出と承認対象の固定**が目的。`crypto.subtle` が使えない環境（HTTPS でも localhost でもない）では、依存を増やさない小さな JavaScript 実装にフォールバックする案を 2B-1 で評価する。

### 4.2 参照整合性（IndexedDB には外部キーがないため、リポジトリ層が同じトランザクション内で検査）
| 規則 | 内容 |
|---|---|
| R1 | `documents.projectId` は存在する Project。`taskId` があれば存在する Task で、`Task.projectId` と一致 |
| R2 | `authorAgentId` があれば存在する Agent |
| R3 | `revisions` は `[docId, 1..currentRevisionNo]` が欠番なく存在する。`currentRevisionNo` は最大の `revNo` |
| R4 | `links` の `from`/`to` の `[docId, revNo]` が存在する（`to` の文書が墓標の場合のみ、対象の改訂版がなくてもよい） |
| R5 | リンクの種別ごとの組み合わせ（表 4.3）を満たす |
| R6 | リンクの対象の改訂版は、起点の改訂版**より前に作成**されている（改訂版単位では循環しない）。「より前」は時計（`createdAt`）ではなく、**単調増加の作成連番（`meta.changeSeq` を刻んだ `createdSeq`）で判定**する（時計のずれ・同一ミリ秒で正当な作成や復元を拒否しないため）。承認状態の畳み込みも時刻ではなく `revokesApprovalId` の参照関係と連番で決める。R3（欠番なし）は墓標を除外して判定する（R7 と同じ） |
| R7 | `approvals` の `[docId, revNo]` が存在し、`contentHash` が当該改訂版と一致（墓標の文書は除く）。`revoke` は同じ改訂版の未取り消しの `approve` を指す |
| R8 | `(projectId, docNo)` は一意 |
| R9 | `drafts` の `baseRevNo` は存在する版（または欠落）。孤立した下書きは警告のみ |
| R10 | 既存の v0.1 の規則（Task/WorkSession の参照、承認と完了の整合、重複 ID の拒否）を維持 |

違反の扱い: **通常の更新では拒否**（トランザクションを中止）。**保存済みデータの検査（整合性検査）では警告のみで、自動修正・自動削除はしない**（v0.1 と同じ方針）。**バックアップの復元では拒否**。

### 4.3 リンクの種別と許される組み合わせ（R5）
| kind | 起点の種別 → 対象の種別 | 意味 |
|---|---|---|
| `responds_to` | `report` → `instruction` / `fix_instruction` | 報告書は、どの指示書（の何版）に基づくか |
| `reviews` | `review` → `report` | レビューは、どの報告書（の何版）に対するものか |
| `requests_fix` | `fix_instruction` → `review` | 修正指示は、どのレビュー（の何版）を受けたものか |
| `accepts` | `acceptance` → `report`（または `review`） | 受入確認は、どの報告書/レビューの何版を確認したか |
| `supersedes` | 同じ種別 → 同じ種別 | この版の文書が、別の文書（の何版）を置き換える |
| `related` | 任意 → 任意（`handover` を含む） | 参考として関連付ける。制約は R1・R4・R6 のみ |

- 方向: リンクは常に「後から作る文書（起点）」が「先に存在した版（対象）」を指す。逆方向（被参照）は `byTarget` インデックスで引く。
- **循環**: 改訂版単位では R6 により生じない。文書単位の循環（報告書 #13 の Rev2 → 修正指示 #15 → レビュー #14 → 報告書 #13 の Rev1 など）は、**修正ループとして正当**なので**拒否しない**（レビュー反映 F-03。R6 により、改訂版単位では常に循環しない）。修正後の報告書は、同じ文書の新しい版として作る（`ui-design.md` 4 章）。
- **版固定の例外**: 「常に最新を指す」リンクは作らない（画面上の「最新版を開く」は、リンクではなく操作）。

### 4.4 文書番号（D-13）
`documents` 作成と同じトランザクション内で `projects.docSeq` を読み出し・加算して `docNo` を割り当てる。トランザクションが直列化されるため、複数タブでも重複しない。削除・アーカイブしても番号は再利用しない。表示は「指示書 #12」のように種別名と番号を使う。

## 5. 文書の状態と派生状態
- 保存される状態: `status`（`active` / `archived`）、`deletedAt`（墓標）。
- **派生状態（保存しない）**: 現行版の承認状態 = 現行版 `[docId, currentRevisionNo]` に対する承認イベントを時刻順に畳み込み（`approve` → 承認済み、続く `revoke` → 取り消し済み）。過去版の承認は「過去の版は承認済み（今は現行版ではない）」として履歴に表示。
- **新しい改訂版には承認を引き継がない**: 改訂版を保存しても承認イベントは作らない。現行版の承認状態は「未承認」から始まる。
- **承認済み文書の編集**: 編集を始める時点で「現行版（Rev N）は承認済みです。保存すると Rev N+1 ができ、Rev N+1 は未承認です。Rev N の承認履歴は残ります」と通知し、保存時に確認する（v0.1 のタスクの警告と同じ考え方）。
- 承認の取り消し: 利用者の明示操作で `revoke` イベントを追加（履歴は残る）。

## 6. 機密情報の取り扱い（D-14）
- `sensitive: true` の文書は、引き継ぎ書の生成の既定の対象外、バックアップ・画面コピー時に確認を表示。
- 本文に、トークン・秘密鍵などの**疑いのあるパターン**があれば、保存時に警告（保存は妨げない。検出は補助で、漏れがあり得る）。
- 文書データを外部へ送信するコードは作らない（検証方法は `security-design.md`）。バックアップファイルは機密を含み得るため、画面に注意書きを表示する。

## 7. v0.1 データとの関係（概要。詳細は `migration-backup-design.md`）
- v0.1 のエンティティの ID・項目は変更しない。新しい項目（`Project.docSeq`、`Agent.archivedAt`）は移行で既定値を補う。
- タスク承認（`Task.ownerApproved`・`approvedAt`）、作業時間、GitHub 同期情報の扱いは v0.1 と同じ。**文書承認とタスク承認は自動連動しない**。
- GitHub 同期情報（観測値）と文書の `GitInfo`（申告値）は別の保存領域・別の表示。相互に書き換えない（照合表示は 2D で任意提供）。
