import type { RecordKind } from './records.js';

export class SyncConflict extends Error {
  constructor(
    readonly code: string,
    readonly details: {
      kind?: RecordKind;
      recordId?: string;
      revision?: string | null;
      deleted?: boolean;
      operationId?: string;
    } = {},
  ) {
    super(code);
  }
}

export function requireDomain(condition: unknown, code: string): asserts condition {
  if (!condition) throw new SyncConflict(code);
}
