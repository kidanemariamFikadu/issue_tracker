import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// The operator command `run --rm migrate node dist/src/commands/backup.js` archives STORAGE_ROOT
// (/data/attachments). If the migrate service does not mount that volume the archive is silently empty.
describe('docker-compose.prod.yml backup wiring', () => {
  const file = path.resolve(process.cwd(), '..', 'docker-compose.prod.yml');
  const text = fs.readFileSync(file, 'utf8').split('\r\n').join('\n');
  const block = (name: string) => {
    const start = text.indexOf(`\n  ${name}:\n`);
    const next = text.slice(start + 1).search(/\n  [a-z]+:\n/);
    return text.slice(start, next < 0 ? undefined : start + 1 + next);
  };

  it.each(['migrate', 'scheduler'])('%s mounts the attachments and backups volumes', (svc) => {
    const b = block(svc);
    expect(b).toContain('attachments:/data/attachments');
    expect(b).toContain(':/backups');
  });
});
