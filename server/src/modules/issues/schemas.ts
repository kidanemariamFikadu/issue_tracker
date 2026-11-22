import { z } from 'zod';
import { booleanParam } from '../../lib/params.js';

/** FR-1.1 - the required intake fields. All of these are required at intake (G2). */
export const createIssueSchema = z.object({
  applicationId: z.coerce.number().int().positive({ message: 'Choose an application.' }),
  issue: z
    .string()
    .trim()
    .min(3, 'The title needs at least 3 characters.')
    .max(255, 'The title cannot be longer than 255 characters.'),
  description: z.string().trim().min(3, 'The description needs at least 3 characters.'),
  stepsToReproduce: z.string().trim().min(3, 'Describe the steps to reproduce.'),
  expectedActual: z.string().trim().min(3, 'Describe the expected and actual result.'),
  categoryId: z.coerce.number().int().positive().optional().nullable(),
});

/** FR-1.5 - the fields a reporter may edit on their own issue while Open or In Progress. */
export const updateIssueSchema = createIssueSchema.partial().omit({ categoryId: true }).extend({
  removeAttachmentIds: z.array(z.string().uuid()).optional(),
});

/** FR-2.1 - triage fields, for developers and admins. */
export const triageSchema = z.object({
  categoryId: z.coerce.number().int().positive().nullable().optional(),
  applicationId: z.coerce.number().int().positive().optional(),
  priority: z.enum(['not_set', 'low', 'medium', 'high']).optional(),
});

/** FR-2.5 - a status move, validated against the lifecycle on the server. */
export const statusSchema = z.object({
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']),
  closeReason: z.enum(['duplicate', 'not_a_bug', 'other']).optional(),
});

/** FR-2.2 - assignment; null unassigns. */
export const assignSchema = z.object({
  assignedTo: z.string().uuid().nullable(),
});

/** FR-2.6 - close as a duplicate of another issue number. */
export const duplicateSchema = z.object({
  originalIssueNumber: z.string().trim().min(1, 'Enter the original issue number.'),
});

/**
 * FR-2.9 - bulk triage. At least one field must be set, or the call does
 * nothing. Assignment inside a bulk change stays admin-only (FR-2.2).
 */
export const bulkTriageSchema = z
  .object({
    issueIds: z
      .array(z.string().uuid())
      .min(1, 'Select at least one issue.')
      .max(200, 'Up to 200 issues can be changed at once.'),
    priority: z.enum(['not_set', 'low', 'medium', 'high']).optional(),
    categoryId: z.coerce.number().int().positive().nullable().optional(),
    status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
    closeReason: z.enum(['duplicate', 'not_a_bug', 'other']).optional(),
    assignedTo: z.string().uuid().nullable().optional(),
  })
  .refine(
    (v) =>
      v.priority !== undefined ||
      v.categoryId !== undefined ||
      v.status !== undefined ||
      v.assignedTo !== undefined,
    { message: 'Choose at least one change to apply.' },
  );

/** FR-4.1 .. FR-4.4 - search, filter, sort, paginate. */
export const listIssuesSchema = z.object({
  search: z.string().trim().max(255).optional(),
  applicationId: z.coerce.number().int().positive().optional(),
  categoryId: z.coerce.number().int().positive().optional(),
  priority: z.enum(['not_set', 'low', 'medium', 'high']).optional(),
  status: z.enum(['open', 'in_progress', 'resolved', 'closed']).optional(),
  assignedTo: z.string().uuid().optional(),
  /** FR-4.3 - quick toggles. */
  mine: booleanParam().optional(),
  assignedToMe: booleanParam().optional(),
  /** FR-8.5 - admins can list deleted issues in order to restore one. */
  deleted: booleanParam().optional(),
  /** FR-4.2 - staff-filed, or from a registered app. */
  source: z.enum(['staff', 'embed']).optional(),
  /** FR-4.2 - every issue one external reporter has filed. */
  externalReporterId: z.string().uuid().optional(),
  sort: z
    .enum([
      'issueNumber',
      'issue',
      'status',
      'priority',
      'createdAt',
      'updatedAt',
      'resolvedAt',
      'application',
      'assignee',
    ])
    .default('createdAt'),
  direction: z.enum(['asc', 'desc']).default('desc'),
  page: z.coerce.number().int().positive().default(1),
  perPage: z.coerce.number().int().min(5).max(100).default(10),
});

export type ListIssuesQuery = z.infer<typeof listIssuesSchema>;
