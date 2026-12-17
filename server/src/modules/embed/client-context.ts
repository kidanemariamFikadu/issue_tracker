import { z } from 'zod';

/**
 * FR-12.6 - the app context the host app sends with an issue: its shape and the
 * length of each field. The server validates against it, and the hosted module
 * page is built from the same limits so that it never sends something the
 * server would refuse. Never editable by the reporter.
 */
export const CONTEXT_LIMITS = {
  appVersion: 60,
  osVersion: 60,
  deviceModel: 120,
  screen: 200,
  language: 35,
} as const;

export const PLATFORMS = ['web', 'android', 'ios'] as const;

const text = (max: number) => z.string().max(max).optional();

export const clientContextSchema = z
  .object({
    appVersion: text(CONTEXT_LIMITS.appVersion),
    platform: z.enum(PLATFORMS).optional(),
    osVersion: text(CONTEXT_LIMITS.osVersion),
    deviceModel: text(CONTEXT_LIMITS.deviceModel),
    screen: text(CONTEXT_LIMITS.screen),
    language: text(CONTEXT_LIMITS.language),
  })
  .strict()
  .optional();
