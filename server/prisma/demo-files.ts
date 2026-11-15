import zlib from 'node:zlib';

/**
 * The seed needs attachments that really open in the browser, so it generates
 * them rather than shipping binaries in the repository. These are tiny, valid
 * PNGs and plain-text logs — enough to exercise the inline preview (NFR-3) and
 * the download path.
 */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([length, typeAndData, crc]);
}

/**
 * A simple banded PNG, so a seeded "screenshot" is visually distinct from its
 * neighbours in the attachment grid.
 */
export function makePng(width: number, height: number, rgb: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter: none
    // A soft vertical gradient plus a band, so it does not read as a flat block.
    const shade = 1 - (y / height) * 0.45;
    const band = y > height * 0.62 && y < height * 0.78;
    for (let x = 0; x < width; x += 1) {
      const i = rowStart + 1 + x * 3;
      const edge = x < 2 || x > width - 3 || y < 2 || y > height - 3;
      const factor = edge ? 0.55 : band ? 1.18 : shade;
      raw[i] = Math.min(255, Math.round(rgb[0] * factor));
      raw[i + 1] = Math.min(255, Math.round(rgb[1] * factor));
      raw[i + 2] = Math.min(255, Math.round(rgb[2] * factor));
    }
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function makeLog(lines: string[]): Buffer {
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}

export const LOG_SAMPLES: Record<string, string[]> = {
  crash: [
    '2026-11-12 08:14:02.113 INFO  sync        starting offline queue flush (12 pending)',
    '2026-11-12 08:14:02.481 DEBUG storage     opening visits.db (schema v9)',
    '2026-11-12 08:14:02.902 WARN  storage     write lock held for 410ms',
    '2026-11-12 08:14:03.004 ERROR storage     SQLITE_BUSY: database is locked',
    '2026-11-12 08:14:03.009 ERROR sync        queue flush aborted, 12 records retained',
    '2026-11-12 08:14:03.051 FATAL app         unhandled exception on main thread',
    '  at VisitRepository.commit (visit_repository.dart:184)',
    '  at SyncWorker._flush (sync_worker.dart:92)',
  ],
  timeout: [
    '2026-11-09 23:01:55.220 INFO  export      requested range 2025-11-01 .. 2026-11-01',
    '2026-11-09 23:02:14.776 INFO  export      14,882 rows matched',
    '2026-11-09 23:02:55.001 WARN  export      still building worksheet after 60s',
    '2026-11-09 23:03:55.118 ERROR export      upstream timeout after 120000ms',
    '2026-11-09 23:03:55.120 ERROR http        504 GET /admin/reports/export',
  ],
  api: [
    '2026-11-14 11:42:09.004 INFO  api         POST /v2/farmers 201 (118ms)',
    '2026-11-14 11:42:09.361 INFO  api         POST /v2/farmers 201 (104ms)',
    '2026-11-14 11:42:09.362 WARN  api         duplicate payload hash 8f31ac… seen twice in 400ms',
  ],
};
