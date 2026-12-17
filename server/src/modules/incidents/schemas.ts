import { z } from 'zod';
import type { IncidentClass } from '@prisma/client';
import { booleanParam } from '../../lib/params.js';
import { EXTERNAL_AUDIENCES } from '../../domain/incident-rules.js';

/**
 * FR-13 - request shapes for the incident routes. Business rules (who may do
 * what, which moves are allowed) live in domain/incident-*.ts; these only say
 * what a well-formed request looks like.
 */

export const CLASSES = ['service', 'security', 'field_safety'] as const;
export const SEVERITIES = ['sev1', 'sev2', 'sev3', 'sev4'] as const;
export const STATUSES = [
  'reported',
  'acknowledged',
  'investigating',
  'contained',
  'resolved',
  'closed',
  'rejected',
] as const;

/**
 * A multipart form sends every field as a string, so structured fields may
 * arrive as JSON text. Anything else is passed through for the schema to judge.
 */
function fromJson(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  if (text === '') return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return value;
  }
}

/** A list of application ids, as a JSON array, a repeated field or a single value. */
const applicationIds = z.preprocess((value) => {
  const parsed = fromJson(value);
  if (parsed === undefined || parsed === null) return parsed;
  return Array.isArray(parsed) ? parsed : [parsed];
}, z.array(z.coerce.number().int().positive()).max(50, 'Name at most 50 applications.'));

const text = (max: number) => z.string().trim().max(max, `Keep it under ${max} characters.`);
const required = (max: number, message: string) => text(max).min(1, message);
const optionalText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), text(max).nullable().optional());

/** A timestamp from the client; the not-in-the-future rule is timeProblem(). */
const instant = z.coerce
  .date({ invalid_type_error: 'Give a date and time.' })
  .refine((d) => !Number.isNaN(d.getTime()), 'Give a date and time.');

/** FR-13.3 - service: what broke for whom. Applications are a top-level field. */
const serviceDetails = z
  .object({
    userImpact: required(2000, 'Say what users could not do.'),
    usersAffected: z.number().int().min(0).nullable().optional(),
    stillHappening: z.boolean({ required_error: 'Say whether it is still happening.' }),
    workaround: optionalText(2000),
  })
  .strict();

/** FR-13.3 - security. The form warns against pasting passwords, keys or tokens. */
const securityDetails = z
  .object({
    dataInvolved: required(2000, 'Say what data or accounts may be involved.'),
    personalData: z.enum(['yes', 'no', 'unknown'], {
      required_error: 'Say whether personal data is involved.',
    }),
    howDiscovered: required(2000, 'Say how it was discovered.'),
    containment: optionalText(2000),
  })
  .strict();

/**
 * FR-13.3 - field and safety. `peopleInvolved` describes people by role only
 * ("two farmers and an agent"); names and phone numbers go in `people`, which is
 * stored apart so it can be restricted and removed (FR-13.16).
 */
const fieldSafetyDetails = z
  .object({
    peopleInvolved: required(2000, 'Describe who was involved, by role.'),
    anyoneHurt: z.boolean({ required_error: 'Say whether anyone was hurt.' }),
    authoritiesInformed: z.boolean({ required_error: 'Say whether the authorities were informed.' }),
    immediateAction: required(2000, 'Say what was done straight away.'),
  })
  .strict();

/**
 * FR-13.3 - on a NEW service incident the estimate of users affected is required
 * (0 is a valid answer). Records filed before this rule keep their empty value,
 * and editing one does not demand it, so this applies to creation only.
 */
const serviceDetailsOnCreate = serviceDetails.extend({
  usersAffected: z
    .number({
      required_error: 'Estimate how many users are affected (0 if none).',
      invalid_type_error: 'Estimate how many users are affected (0 if none).',
    })
    .int('Use a whole number.')
    .min(0, 'Use 0 or more.'),
});

export const DETAIL_SCHEMAS = {
  service: serviceDetails,
  security: securityDetails,
  field_safety: fieldSafetyDetails,
} as const satisfies Record<IncidentClass, z.ZodTypeAny>;

/** Validates the class-specific fields; throws a ZodError under `details.*`. */
export function parseDetails(
  cls: IncidentClass,
  value: unknown,
  options: { creating?: boolean } = {},
): Record<string, unknown> {
  const schema = options.creating && cls === 'service' ? serviceDetailsOnCreate : DETAIL_SCHEMAS[cls];
  const result = schema.safeParse(value ?? {});
  if (!result.success) {
    throw new z.ZodError(result.error.issues.map((i) => ({ ...i, path: ['details', ...i.path] })));
  }
  return result.data as Record<string, unknown>;
}

/** FR-13.16 - a person involved in a field or safety incident. */
export const personSchema = z.object({
  role: required(100, 'Give their role, such as farmer or agent.'),
  name: required(200, 'Give their name.'),
  contact: optionalText(200),
});

const people = z.preprocess(fromJson, z.array(personSchema).max(50, 'Add at most 50 people.'));

/** FR-13.2 - the report form. */
export const createIncidentSchema = z.object({
  class: z.enum(CLASSES, { required_error: 'Choose a class.' }),
  typeId: z.coerce.number().int().positive({ message: 'Choose a type.' }),
  title: z
    .string()
    .trim()
    .min(3, 'The title needs at least 3 characters.')
    .max(255, 'The title cannot be longer than 255 characters.'),
  description: z.string().trim().min(3, 'The description needs at least 3 characters.').max(20_000),
  severity: z.enum(SEVERITIES, { required_error: 'Choose a severity.' }),
  occurredAt: instant,
  detectedAt: instant,
  location: optionalText(255),
  region: optionalText(120),
  applicationIds: applicationIds.optional(),
  details: z.preprocess(fromJson, z.unknown()),
  people: people.optional(),
});

/** PATCH /incidents/:id - lead or admin; `class` is admin only. */
export const updateIncidentSchema = z
  .object({
    class: z.enum(CLASSES).optional(),
    typeId: z.coerce.number().int().positive().optional(),
    title: createIncidentSchema.shape.title.optional(),
    description: createIncidentSchema.shape.description.optional(),
    location: optionalText(255),
    region: optionalText(120),
    applicationIds: applicationIds.optional(),
    details: z.preprocess(fromJson, z.unknown()).optional(),
    /** Required, by the route, when a class change removes the 72-hour external duty. */
    dutyRemovalReason: optionalText(2000),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), {
    message: 'Nothing to change.',
  });

export const statusSchema = z.object({
  status: z.enum(STATUSES),
  reason: optionalText(2000),
  resolutionSummary: optionalText(5000),
});

export const severitySchema = z.object({
  severity: z.enum(SEVERITIES),
  reason: required(2000, 'Say why the severity is changing.'),
});

export const leadSchema = z.object({ leadId: z.string().uuid('Choose a lead.') });

export const participantSchema = z.object({ userId: z.string().uuid('Choose a person.') });

export const noteSchema = z.object({
  text: required(10_000, 'Write the note.'),
  happenedAt: instant.optional(),
  shared: z.boolean().default(false),
});

export const linkIssueSchema = z
  .object({
    issueId: z.string().uuid().optional(),
    issueNumber: z.string().trim().min(1).max(30).optional(),
  })
  .refine((v) => v.issueId || v.issueNumber, { message: 'Give the issue number.' });

/** FR-13.12 - every field of the review. */
export const reviewSchema = z.object({
  whatHappened: required(20_000, 'Say what happened.'),
  impact: required(20_000, 'Describe the impact.'),
  rootCause: required(20_000, 'Give the root cause or contributing factors.'),
  wentWell: required(20_000, 'Say what went well.'),
  wentBadly: required(20_000, 'Say what did not go well.'),
});

const dateOnly = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-30.')
  .refine((v) => {
    const t = Date.parse(`${v}T00:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === v;
  }, 'That is not a real date.');

/** FR-13.13 */
export const createActionSchema = z.object({
  description: required(2000, 'Describe the action.'),
  ownerId: z.string().uuid('Choose an owner.'),
  dueDate: dateOnly,
  issueId: z.string().uuid().nullable().optional(),
});

export const updateActionSchema = z
  .object({
    description: required(2000, 'Describe the action.').optional(),
    ownerId: z.string().uuid().optional(),
    dueDate: dateOnly.optional(),
    issueId: z.string().uuid().nullable().optional(),
    state: z.enum(['open', 'done', 'dropped']).optional(),
    droppedReason: optionalText(2000),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), { message: 'Nothing to change.' });

/**
 * FR-13.20 - what one audience was told (when, to whom, under what reference),
 * or that nobody in it is affected (with a reason). Whether "none affected" is
 * allowed for the audience is decided in domain/incident-rules.ts.
 */
const audience = z.enum(EXTERNAL_AUDIENCES, { message: 'Choose who was told.' });
export const externalNoticeSchema = z.discriminatedUnion(
  'outcome',
  [
    z.object({
      audience,
      outcome: z.literal('told'),
      toldAt: instant,
      recipient: required(255, 'Say who was told.'),
      reference: required(255, 'Give the reference.'),
    }),
    z.object({
      audience,
      outcome: z.literal('none_affected'),
      reason: required(2000, 'Say why no one in this group is affected.'),
    }),
  ],
  { errorMap: () => ({ message: 'Say whether they were told or none are affected.' }) },
);

export const deleteSchema = z.object({
  reason: required(2000, 'Say why this incident is being deleted.'),
});

/** FR-13.15 - list, board and export filters, all kept in the address. */
export const listIncidentsSchema = z
  .object({
    search: z.string().trim().max(255).optional(),
    class: z.enum(CLASSES).optional(),
    typeId: z.coerce.number().int().positive().optional(),
    severity: z.enum(SEVERITIES).optional(),
    status: z.enum(STATUSES).optional(),
    applicationId: z.coerce.number().int().positive().optional(),
    region: z.string().trim().max(120).optional(),
    leadId: z.string().uuid().optional(),
    /** Whole UTC days on the reported date, both ends included. */
    from: dateOnly.optional(),
    to: dateOnly.optional(),
    deleted: booleanParam().optional(),
    sort: z
      .enum(['number', 'title', 'severity', 'status', 'createdAt', 'updatedAt', 'occurredAt'])
      .default('createdAt'),
    direction: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().positive().default(1),
    perPage: z.coerce.number().int().min(5).max(100).default(20),
    /** Export only: names and contacts of people involved (FR-13.16). */
    includePeople: booleanParam().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.from && v.to && v.to < v.from) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: 'The end date is before the start date.' });
    }
  });

export type ListIncidentsQuery = z.infer<typeof listIncidentsSchema>;

export { dateOnly };
