import axios, { isAxiosError } from 'axios';
import { config } from '../../config';
import { logger } from '../../lib/logger';
import { clock } from '../../lib/clock';
import { ServiceUnavailableError } from '../../lib/errors';

export interface KarmaResult {
  identity: string;
  blacklisted: boolean;
  reason: string | null;
  checkedAt: string;
}

interface KarmaResponse {
  status: string;
  message: string;
  data: { karma_identity: string; reason: string | null } | null;
}

/** Signup must answer within 5 seconds, and it still has to hash a password after this call. */
const TIMEOUT_MS = 3_000;
/** A result may not be used once it is an hour old. The margin covers the time between this check and the decision. */
const MAX_AGE_MS = 55 * 60 * 1000;
const MAX_CACHED = 10_000;

const http = axios.create({
  baseURL: config.adjutor.baseUrl,
  headers: { Authorization: `Bearer ${config.adjutor.apiKey}`, Accept: 'application/json' },
});

const lookups = new Map<string, KarmaResult>();

/** Throws KARMA_UNAVAILABLE when there is no trustworthy answer: callers must refuse, never assume a clean record. */
export async function checkKarma(identity: string): Promise<KarmaResult> {
  const now = clock.now();
  const cached = lookups.get(identity);
  if (cached && now.getTime() - Date.parse(cached.checkedAt) < MAX_AGE_MS) {
    return cached;
  }
  lookups.delete(identity);

  // Dated from before the request, so a slow answer never looks fresher than it is.
  const result = { identity, ...(await lookUp(identity)), checkedAt: now.toISOString() };

  const oldest = lookups.keys().next();
  if (lookups.size >= MAX_CACHED && !oldest.done) {
    lookups.delete(oldest.value);
  }
  lookups.set(identity, result);
  return result;
}

async function lookUp(identity: string): Promise<Pick<KarmaResult, 'blacklisted' | 'reason'>> {
  try {
    const { data } = await http.get<KarmaResponse>(`/verification/karma/${encodeURIComponent(identity)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS), // unlike axios' own timeout, this also covers connecting
    });
    return { blacklisted: Boolean(data.data), reason: data.data?.reason ?? null };
  } catch (error) {
    if (isAxiosError(error) && error.response?.status === 404) {
      return { blacklisted: false, reason: null };
    }
    // The axios error object carries our API key in its headers, so only these fields are logged.
    const { code, response } = isAxiosError(error) ? error : { code: String(error), response: undefined };
    logger.error({ code, status: response?.status }, 'karma lookup failed');
    throw new ServiceUnavailableError('KARMA_UNAVAILABLE', 'We cannot complete our checks right now. Please try again shortly');
  }
}
