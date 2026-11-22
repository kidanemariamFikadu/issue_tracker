/**
 * Secrets that are fine on a laptop and a breach in production.
 *
 * `.env.example` ships a placeholder JWT secret and an all-zero
 * INTEGRATION_SECRET_KEY so a fresh clone runs. A deployment that forgot to
 * replace them would sign sessions with a public string and encrypt every
 * registered app's secret with a key anyone can read. In production the server
 * refuses to start instead.
 */
export function productionSecretProblems(values: {
  JWT_SECRET: string;
  INTEGRATION_SECRET_KEY: string;
}): string[] {
  const problems: string[] = [];

  const key = values.INTEGRATION_SECRET_KEY;
  if (/^(.)\1*$/.test(key)) {
    problems.push(
      'INTEGRATION_SECRET_KEY is a repeated character (the development default). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
    );
  }

  const jwt = values.JWT_SECRET;
  if (jwt.length < 32) {
    problems.push('JWT_SECRET must be at least 32 characters in production.');
  }
  if (/change[-_ ]?me|example|placeholder|password|secret123|^(.)\1*$/i.test(jwt)) {
    problems.push('JWT_SECRET is still a placeholder. Set a long random value.');
  }
  if (jwt === key) {
    problems.push('JWT_SECRET and INTEGRATION_SECRET_KEY must be different values.');
  }
  return problems;
}
