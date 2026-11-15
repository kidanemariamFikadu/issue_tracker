import { prisma } from '../prisma.js';
import { env } from '../env.js';

/**
 * FR-9.1 / FR-9.4 - authenticate against the Lersha platform and import the
 * agent roster, upserting on the external ID. Credentials come from the
 * environment only; they are never written to the database or the repository.
 *
 * The response shape is defensive on purpose: the remote field names are not
 * pinned down in the PRD (see the note in README), so the mapping is kept in
 * one place and tolerates the common spellings.
 */

type RemoteAgent = {
  id?: string | number;
  agent_id?: string | number;
  first_name?: string;
  firstName?: string;
  middle_name?: string | null;
  middleName?: string | null;
  last_name?: string | null;
  lastName?: string | null;
  phone?: string | null;
  phone_number?: string | null;
};

export type SyncResult = {
  fetched: number;
  created: number;
  updated: number;
  deactivated: number;
};

function assertConfigured(): { baseUrl: string; clientId: string; clientSecret: string } {
  const { LERSHA_BASE_URL, LERSHA_CLIENT_ID, LERSHA_CLIENT_SECRET } = env;
  if (!LERSHA_BASE_URL || !LERSHA_CLIENT_ID || !LERSHA_CLIENT_SECRET) {
    throw new Error(
      'Lersha credentials are not configured. Set LERSHA_BASE_URL, LERSHA_CLIENT_ID and LERSHA_CLIENT_SECRET.',
    );
  }
  return {
    baseUrl: LERSHA_BASE_URL.replace(/\/$/, ''),
    clientId: LERSHA_CLIENT_ID,
    clientSecret: LERSHA_CLIENT_SECRET,
  };
}

async function authenticateWithLersha(config: ReturnType<typeof assertConfigured>) {
  const response = await fetch(`${config.baseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'client_credentials',
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  });
  if (!response.ok) {
    throw new Error(`Lersha authentication failed: ${response.status} ${response.statusText}`);
  }
  const body = (await response.json()) as { access_token?: string; token?: string };
  const token = body.access_token ?? body.token;
  if (!token) throw new Error('Lersha authentication returned no access token.');
  return token;
}

async function fetchRoster(
  config: ReturnType<typeof assertConfigured>,
  token: string,
): Promise<RemoteAgent[]> {
  const agents: RemoteAgent[] = [];
  let page = 1;

  // Paginates until a page comes back empty, so a large roster is not truncated.
  for (;;) {
    const url = new URL(`${config.baseUrl}/api/agents`);
    url.searchParams.set('page', String(page));
    url.searchParams.set('per_page', '200');

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    });
    if (!response.ok) {
      throw new Error(`Lersha roster request failed: ${response.status} ${response.statusText}`);
    }

    const body = (await response.json()) as RemoteAgent[] | { data?: RemoteAgent[] };
    const batch = Array.isArray(body) ? body : (body.data ?? []);
    agents.push(...batch);

    if (batch.length === 0 || Array.isArray(body)) break;
    page += 1;
    if (page > 200) break; // hard stop against a misbehaving endpoint
  }

  return agents;
}

function normalise(agent: RemoteAgent) {
  const lershaId = String(agent.id ?? agent.agent_id ?? '').trim();
  const firstName = (agent.first_name ?? agent.firstName ?? '').trim();
  if (!lershaId || !firstName) return null;
  return {
    lershaId,
    firstName,
    middleName: (agent.middle_name ?? agent.middleName ?? null) || null,
    lastName: (agent.last_name ?? agent.lastName ?? null) || null,
    phone: (agent.phone ?? agent.phone_number ?? null) || null,
  };
}

/** FR-9.1 - the nightly import. */
export async function syncLershaAgents(): Promise<SyncResult> {
  const config = assertConfigured();
  const token = await authenticateWithLersha(config);
  const remote = await fetchRoster(config, token);

  const rows = remote.map(normalise).filter((r): r is NonNullable<typeof r> => r !== null);
  const seen = new Set(rows.map((r) => r.lershaId));

  // Which of these already exist, so the run can report created vs updated.
  const existing = new Set(
    (
      await prisma.lershaAgent.findMany({
        where: { lershaId: { in: [...seen] } },
        select: { lershaId: true },
      })
    ).map((a) => a.lershaId),
  );

  let created = 0;
  let updated = 0;

  for (const row of rows) {
    await prisma.lershaAgent.upsert({
      where: { lershaId: row.lershaId },
      create: { ...row, active: true, syncedAt: new Date() },
      update: { ...row, active: true, syncedAt: new Date() },
    });
    if (existing.has(row.lershaId)) updated += 1;
    else created += 1;
  }

  /**
   * FR-9.1 - agents no longer in the roster are marked inactive, not deleted,
   * so issue records never lose their agent.
   */
  const { count: deactivated } = await prisma.lershaAgent.updateMany({
    where: { active: true, lershaId: { notIn: [...seen] } },
    data: { active: false },
  });

  return { fetched: rows.length, created, updated, deactivated };
}

/**
 * FR-9.2 - clear the local agent list, keeping any agent referenced by an
 * issue so issue records never lose their agent.
 */
export async function clearLershaAgents(): Promise<{ deleted: number; kept: number }> {
  const referenced = await prisma.issueReport.findMany({
    where: { agentId: { not: null } },
    select: { agentId: true },
    distinct: ['agentId'],
  });
  const keep = referenced
    .map((r) => r.agentId)
    .filter((id): id is number => id !== null);

  const { count } = await prisma.lershaAgent.deleteMany({
    where: keep.length ? { id: { notIn: keep } } : {},
  });

  return { deleted: count, kept: keep.length };
}
