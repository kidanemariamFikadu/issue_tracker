import type { IssueStatus, Priority } from '@prisma/client';

/**
 * FR-2.9 - what a bulk change would actually alter on one issue.
 *
 * A field set to the value the issue already has is not a change: it is not
 * written, not recorded in the history and not notified. And assignment is judged
 * against the status the issue WILL have (FR-2.2), so "reopen and assign" works in one call
 * exactly as it does through the single-issue routes.
 */
export type BulkRequest = {
  priority?: Priority;
  categoryId?: number | null;
  status?: IssueStatus;
  assignedTo?: string | null;
};

export type BulkCurrent = {
  priority: Priority;
  categoryId: number | null;
  status: IssueStatus;
  assignedTo: string | null;
};

export type BulkPlan = {
  priority: boolean;
  category: boolean;
  status: boolean;
  assignee: boolean;
  /** The status after the change, which the assignment rule is evaluated against. */
  statusAfter: IssueStatus;
  /** Nothing the request asks for differs from what the issue already has. */
  noChange: boolean;
  /** Assignment would change a resolved or closed issue. */
  assignmentBlocked: boolean;
};

export function planBulkChange(current: BulkCurrent, req: BulkRequest): BulkPlan {
  const priority = req.priority !== undefined && req.priority !== current.priority;
  const category = req.categoryId !== undefined && (req.categoryId ?? null) !== current.categoryId;
  const status = req.status !== undefined && req.status !== current.status;
  const assignee = req.assignedTo !== undefined && (req.assignedTo ?? null) !== current.assignedTo;
  const statusAfter = status ? req.status! : current.status;
  return {
    priority,
    category,
    status,
    assignee,
    statusAfter,
    noChange: !priority && !category && !status && !assignee,
    assignmentBlocked: assignee && statusAfter !== 'open' && statusAfter !== 'in_progress',
  };
}
