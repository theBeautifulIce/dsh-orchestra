import { profileQueryScope, profileTaskPredicate, profileCursorFilter } from '../local-query-scope.ts'
// 记忆批次只读投影（S5-I）：面板 GET /v1/memory/batches 的服务端读模型。
// 口径逐字对齐 src/client/api/types.ts:52-71（MemoryBatchView / MemoryItemView）。
// 只读：不写任何表、不改迁移、不碰审批命令层；四个计数一律从 items 真数出来。
import { OrchError } from '../../core/errors.ts';
import type { Db } from '../../infra/sqlite/driver.ts';
import { decodeCursor, encodeCursor, makeCursor } from './cursor.ts';
import { withReadTx } from './read-tx.ts';

const MEMORY_BATCHES_LIMIT_MAX = 100;
const CURSOR_KIND = 'memory_batches';
/** 摘要长度口径：正文前 80 字（与审批卡 buildApprovalCard 的 digest 一致）。 */
const DIGEST_MAX = 80;

/** 批次状态：规格 §9.10 的十二个值，与客户端 MemoryBatchStatus 逐字一致。 */
export type MemoryBatchStatus =
  | 'draft'
  | 'evaluating'
  | 'awaiting_human'
  | 'approved'
  | 'applying'
  | 'applied'
  | 'empty'
  | 'blocked'
  | 'declined'
  | 'expired'
  | 'failed'
  | 'indeterminate';

/** 条目状态：规格 §9.10 的五个值，与客户端 MemoryItemStatus 逐字一致。 */
export type MemoryItemStatus = 'proposed' | 'approved' | 'skipped' | 'applied' | 'failed';

const BATCH_STATUSES: ReadonlySet<string> = new Set<MemoryBatchStatus>([
  'draft', 'evaluating', 'awaiting_human', 'approved', 'applying', 'applied',
  'empty', 'blocked', 'declined', 'expired', 'failed', 'indeterminate',
]);

const ITEM_STATUSES: ReadonlySet<string> = new Set<MemoryItemStatus>([
  'proposed', 'approved', 'skipped', 'applied', 'failed',
]);

/** 一条记忆条目（面板只读）。字段与 src/client/api/types.ts:39-49 一一对应。 */
export type MemoryItemView = {
  client_key: string;
  layer: string;
  title: string;
  digest: string;
  content: string | null;
  content_deferred?: true;
  source: string | null;
  status: MemoryItemStatus;
  verdict: string | null;
  judge_reason: string | null;
};

/** 一次记忆整理批次（面板只读）。字段与 src/client/api/types.ts:52-71 一一对应。 */
export type MemoryBatchView = {
  source_run_id?: string;
  batch_id: string;
  task_id: string;
  status: MemoryBatchStatus;
  attempt: number;
  outcome: string | null;
  total_count: number;
  pending_count: number;
  applied_count: number;
  skipped_count: number;
  items: MemoryItemView[];
  evaluation_id: string | null;
  proposal_hash: string | null;
  decision_id: string | null;
  decision_revision: number | null;
  allowed_resolutions: string[] | null;
  recovery_available?: boolean;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

export type ListMemoryBatchesParams = {
  localSourceScope?:string;
  task_id?: string;
  limit?: number;
  cursor?: string;
  now?: number;
  recoveryEnabled?: boolean;
  projection?: 'preview' | 'full';
};

export type MemoryBatchPage = {
  items: MemoryBatchView[];
  next_cursor: string | null;
  as_of_seq: number;
};

type BatchRow = Record<string, unknown> & {
  batch_id: string;
  task_id: string;
  status: string;
  attempt: number;
  outcome: string | null;
  proposal_hash: string | null;
  evaluation_id: string | null;
  decision_id: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
};

type ItemRow = Record<string, unknown> & {
  batch_id: string;
  client_key: string;
  layer: string;
  title: string;
  content: string;
  status: string;
  verdict: string | null;
  judge_reason: string | null;
};

type DecisionRow = Record<string, unknown> & {
  decision_id: string;
  revision: number;
  payload_json: string;
};

function toBatchStatus(raw: unknown): MemoryBatchStatus {
  const value = String(raw ?? '');
  if (!BATCH_STATUSES.has(value)) {
    throw new OrchError('SERVICE_UNAVAILABLE', '记忆批次状态不在规格枚举内', { status: value });
  }
  return value as MemoryBatchStatus;
}

function toItemStatus(raw: unknown): MemoryItemStatus {
  const value = String(raw ?? '');
  if (!ITEM_STATUSES.has(value)) {
    throw new OrchError('SERVICE_UNAVAILABLE', '记忆条目状态不在规格枚举内', { status: value });
  }
  return value as MemoryItemStatus;
}

function text(raw: unknown): string | null {
  return typeof raw === 'string' ? raw : null;
}

/** 摘要：正文前 80 字（没有来源列时也不许编）。 */
function digestOf(content: string): string {
  return content.slice(0, DIGEST_MAX);
}

/**
 * 从裁决卡的 payload_json 里读 allowed_resolutions。
 * 读不到（没有这张卡 / JSON 解不开 / 键不存在 / 不是字符串数组）一律给空数组，不许编。
 */
function allowedResolutionsFromPayload(payloadJson: unknown): string[] {
  if (typeof payloadJson !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(payloadJson);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return [];
  const value = (parsed as Record<string, unknown>).allowed_resolutions;
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/**
 * allowed_resolutions 口径（规格 §9.6 / §9.7）：
 * - awaiting_human：从关联裁决的 payload_json.allowed_resolutions 读，读不到给空数组；
 * - indeterminate：只给 ['abandon']（部分写入后的唯一出路）；
 * - 其余状态：null（不是这个状态就没有这组可选动作）。
 */
function allowedResolutionsOf(status: MemoryBatchStatus, decision: DecisionRow | undefined): string[] | null {
  if (status === 'awaiting_human') {
    return decision ? allowedResolutionsFromPayload(decision.payload_json) : [];
  }
  if (status === 'indeterminate') return ['abandon'];
  return null;
}

function toItemView(row: ItemRow, preview = false): MemoryItemView {
  return {
    client_key: String(row.client_key ?? ''),
    layer: String(row.layer ?? ''),
    title: String(row.title ?? ''),
    digest: digestOf(String(row.content ?? '')),
    content: !preview && typeof row.content === 'string' ? row.content : null,
    ...(preview && { content_deferred: true as const }),
    // Only an authorized, same-task run can supply provenance. A batch
    // reference alone is not evidence of the origin of an individual claim.
    source: typeof row.source_run_id === 'string' && typeof row.source_title === 'string'
      ? row.source_title + ' · 来源运行 ' + row.source_run_id : null,
    status: toItemStatus(row.status),
    verdict: text(row.verdict),
    judge_reason: text(row.judge_reason),
  };
}

/**
 * 四个计数一律从 items 真数出来，不读 memory_batches 上的冗余列：
 * - total_count   = 条目总数
 * - pending_count = 还没定下来的条目（proposed 或 approved）
 * - applied_count = 写进去的条目（applied）
 * - skipped_count = 不写的条目（skipped）
 */
function toBatchView(row: BatchRow, items: MemoryItemView[], decision: DecisionRow | undefined): MemoryBatchView {
  const status = toBatchStatus(row.status);
  return {
    batch_id: String(row.batch_id ?? ''),
    task_id: String(row.task_id ?? ''),
    status,
    attempt: Number(row.attempt ?? 0),
    outcome: text(row.outcome),
    total_count: items.length,
    pending_count: items.filter((item) => item.status === 'proposed' || item.status === 'approved').length,
    applied_count: items.filter((item) => item.status === 'applied').length,
    skipped_count: items.filter((item) => item.status === 'skipped').length,
    items,
    evaluation_id: text(row.evaluation_id),
    proposal_hash: text(row.proposal_hash),
    decision_id: text(row.decision_id),
    decision_revision: decision ? Number(decision.revision ?? 0) : null,
    allowed_resolutions: allowedResolutionsOf(status, decision),
    error_message: text(row.error_message),
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
  };
}

/**
 * 列出记忆批次（只读）。
 * 排序：created_at DESC, batch_id DESC（与 memory_batches_task_created_idx 一致）；
 * 分页：键集游标 + limit 上限 100；只读事务里一次读出 as_of_seq。
 */
export function listMemoryBatches(db: Db, params: ListMemoryBatchesParams = {}): MemoryBatchPage {
  const limit = params.limit ?? 50;
  if (!Number.isInteger(limit) || limit < 1) throw new OrchError('PAYLOAD_SCHEMA_INVALID', 'limit 要是正整数', { limit });
  if (limit > MEMORY_BATCHES_LIMIT_MAX) throw new OrchError('RANGE_TOO_LARGE', '一次最多要 ' + String(MEMORY_BATCHES_LIMIT_MAX) + ' 条', { limit });
  return withReadTx(db, (ctx) => {
    const scope=profileQueryScope(ctx.tx,params.localSourceScope);
    const filter=profileCursorFilter({task_id:params.task_id??null},scope);
    const where: string[] = [];
    const values: unknown[] = [];
    const preview = params.projection === 'preview';
    // The source-leading index can seek directly to a sparse source's next page.
    // Unindexed read-only history and public API callers retain their original contract.
    const sourceOrder = scope && !filter.task_id && ctx.tx.get("SELECT 1 FROM sqlite_schema WHERE name='local_memory_batch_order' AND type='table'");
    const order = sourceOrder ? 'o' : 'memory_batches';
    if (sourceOrder) { where.push('o.source_scope=?'); values.push(scope); }
    if (scope) { where.push(profileTaskPredicate(scope,'memory')); values.push(scope); }
    if (filter.task_id) { where.push('memory_batches.task_id=?'); values.push(filter.task_id); }
    if (params.cursor) {
      const cursor = decodeCursor(params.cursor, CURSOR_KIND, filter, params.now);
      where.push(`(${order}.created_at,${order}.batch_id) < (?,?)`);
      values.push(cursor.last_key, cursor.last_id);
    }
    const from = sourceOrder
      ? ' FROM local_memory_batch_order o CROSS JOIN memory_batches ON memory_batches.batch_id=o.batch_id AND memory_batches.created_at=o.created_at'
      : ' FROM memory_batches';
    const rows = ctx.tx.all<BatchRow>(
      'SELECT memory_batches.batch_id,task_id,status,attempt,outcome,proposal_hash,evaluation_id,decision_id,'
      + 'error_message,memory_batches.created_at,updated_at'
      + (preview ? `, (SELECT r.run_id FROM runs r
          WHERE r.run_id=memory_batches.source_run_id AND r.task_id=memory_batches.task_id AND r.status='succeeded') AS source_run_id` : '')
      + (params.recoveryEnabled ? `, EXISTS (SELECT 1 FROM node_runs n
          LEFT JOIN memory_write_recoveries mr ON mr.node_run_id = n.node_run_id
          WHERE n.node_run_id = memory_batches.apply_node_run_id
            AND ((memory_batches.status = 'applying' AND n.status = 'indeterminate_side_effect')
              OR (memory_batches.status = 'indeterminate' AND mr.status IN ('inspected','abandoned')))) AS recovery_available` : '')
      + from + (where.length ? ' WHERE ' + where.join(' AND ') : '')
      + ` ORDER BY ${order}.created_at DESC,${order}.batch_id DESC LIMIT ?`, [...values, limit + 1],
    );

    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;

    const batchIds = page.map((row) => String(row.batch_id ?? ''));
    const itemRows = batchIds.length
      ? ctx.tx.all<ItemRow>(
        // A byte prefix covers 80 UTF-16 code units and preserves embedded NUL.
        'SELECT batch_id,client_key,layer,title,' + (preview ? 'CAST(substr(CAST(content AS BLOB),1,320) AS TEXT)' : 'content')
        + ' AS content,status,verdict,judge_reason FROM memory_items '
        + 'WHERE batch_id IN (' + batchIds.map(() => '?').join(',') + ') ORDER BY batch_id, client_key',
        batchIds,
      )
      : [];

    const decisionIds = [...new Set(page.map((row) => text(row.decision_id)).filter((id): id is string => id !== null))];
    const decisionRows = decisionIds.length
      ? ctx.tx.all<DecisionRow>(
        'SELECT decision_id, revision, payload_json FROM decisions WHERE decision_id IN ('
        + decisionIds.map(() => '?').join(',') + ')',
        decisionIds,
      )
      : [];

    const itemsByBatch = new Map<string, MemoryItemView[]>();
    for (const row of itemRows) {
      const batchId = String(row.batch_id ?? '');
      const bucket = itemsByBatch.get(batchId);
      if (bucket) bucket.push(toItemView(row, preview));
      else itemsByBatch.set(batchId, [toItemView(row, preview)]);
    }
    const decisionById = new Map<string, DecisionRow>();
    for (const row of decisionRows) decisionById.set(String(row.decision_id ?? ''), row);

    const items = page.map((row) => {
      const batchId = String(row.batch_id ?? '');
      const decisionId = text(row.decision_id);
      const decision = decisionId ? decisionById.get(decisionId) : undefined;
      return {
        ...(preview && typeof row.source_run_id === 'string' ? { source_run_id: row.source_run_id } : {}),
        ...toBatchView(row, itemsByBatch.get(batchId) ?? [], decision),
        ...(params.recoveryEnabled ? { recovery_available: row.recovery_available === 1 } : {}),
      };
    });

    const last = page[page.length - 1];
    const next_cursor = hasMore && last
      ? encodeCursor(makeCursor(CURSOR_KIND, filter, String(last.created_at ?? ''), String(last.batch_id ?? ''), ctx.as_of_seq, params.now))
      : null;
    return { items, next_cursor, as_of_seq: ctx.as_of_seq };
  });
}

export type MemoryItemParams = { batch_id: string; client_key: string; localSourceScope?: string };
export function getMemoryItem(db: Db, params: MemoryItemParams): { item: MemoryItemView; as_of_seq: number } {
  if (!params.batch_id || params.batch_id.length > 256 || !/^[a-z0-9_-]{1,64}$/.test(params.client_key)) {
    throw new OrchError('PAYLOAD_SCHEMA_INVALID', '记忆批次或条目编号无效');
  }
  return withReadTx(db, ctx => {
    const scope=profileQueryScope(ctx.tx,params.localSourceScope);
    const item=ctx.tx.get<ItemRow>(`SELECT i.batch_id,i.client_key,i.layer,i.title,i.content,i.status,i.verdict,i.judge_reason,
        r.run_id AS source_run_id, t.title AS source_title
      FROM memory_items i JOIN memory_batches ON memory_batches.batch_id=i.batch_id
      LEFT JOIN runs r ON r.run_id=memory_batches.source_run_id AND r.task_id=memory_batches.task_id AND r.status='succeeded'
      LEFT JOIN tasks t ON t.task_id=r.task_id
      WHERE i.batch_id=? AND i.client_key=?` + (scope ? ' AND '+profileTaskPredicate(scope,'memory') : ''),
      [params.batch_id,params.client_key,...(scope?[scope]:[])]);
    if (!item) throw new OrchError('NOT_FOUND','未找到可读取的记忆条目');
    return { item: toItemView(item), as_of_seq: ctx.as_of_seq };
  });
}
