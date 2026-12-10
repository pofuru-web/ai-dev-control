// 保存スキーマの共有定義（store.mjs と physical.mjs の循環参照を避けるための分離）。
export const KEYPATHS = { meta: 'key', projects: 'id', agents: 'id', tasks: 'id', workSessions: 'id', counters: 'key', documents: 'id', revisions: ['docId', 'revNo'], links: 'id', approvals: 'id', templates: 'id', drafts: 'id', endedDrafts: 'id', events: 'id', legacyArchive: 'id', opResults: 'opId', ghSnapshots: 'projectId' };
/** 初期状態。dbId は DB 固有の識別子（作成時に一度だけ発行し、同じ DB の生存中は変わらない）。操作 ID・セッション ID に埋め込み、別 DB で発行された ID を拒否するために使う（S-05）。 */
export const INITIAL_STATE = () => ({ key: 'state', dbId: crypto.randomUUID(), leaseGen: 0, epoch: 1, managedRevision: 0, changeSeq: 0, draftSeq: 0, writable: true, schemaVersion: 3, lease: null, restore: null, migration: null });
