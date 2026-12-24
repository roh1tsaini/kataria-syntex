/** Most rows one bulk statement carries. */
const BULK_STATEMENT_MAX_ROWS = 50;

/**
 * Statement byte bound for one bulk write, compared against `bulkRowBytes`
 * estimates rather than raw payload sizes. The TiDB HTTP driver documents no
 * per-request cap of its own, so the bound stays conservative on purpose: one
 * million estimated bytes keeps every multi-row chunk far inside a single
 * round trip, well below TiDB's default 64 MiB max_allowed_packet. A row
 * whose estimate alone exceeds the bound still forms its own chunk, so a
 * valid oversized payload keeps writing alone.
 */
const BULK_STATEMENT_MAX_BYTES = 1_000_000;

/**
 * Fixed per-row byte allowance for the statement syntax around a payload:
 * parentheses, commas, quotes and the non-payload columns such as ids and
 * timestamps, each also escaped worst case.
 */
const BULK_ROW_SYNTAX_BYTES = 1_024;

const textEncoder = new TextEncoder();

/** UTF-8 byte length, the unit the bulk statement byte bound counts in. */
function utf8Bytes(text: string): number {
  return textEncoder.encode(text).byteLength;
}

/**
 * Conservative byte estimate for one row inside a bulk statement. The TiDB
 * HTTP driver inlines every value into the SQL text and escapes quotes,
 * backslashes and control characters into two-byte sequences, so any payload
 * byte can double: payload bytes count twice, plus the fixed syntax
 * allowance. Chunk bounds compare against this estimate, so the emitted
 * statement stays under the byte cap even for a worst-case payload.
 */
export function bulkRowBytes(payload: string): number {
  return utf8Bytes(payload) * 2 + BULK_ROW_SYNTAX_BYTES;
}

/**
 * Split rows into statement-sized chunks bounded by row count and by the
 * estimated statement bytes, so one bulk write stays inside a single TiDB
 * HTTP round trip. Callers measure each row with `bulkRowBytes`, which counts
 * payload bytes twice for worst-case driver escaping plus a fixed syntax
 * allowance. Chunks keep the input order, and a row that alone exceeds the
 * byte bound still forms its own chunk.
 */
export function chunkBounded<Row>(
  rows: readonly Row[],
  bytes: (row: Row) => number,
  maxRows = BULK_STATEMENT_MAX_ROWS,
  maxBytes = BULK_STATEMENT_MAX_BYTES,
): Row[][] {
  const chunks: Row[][] = [];
  let chunk: Row[] = [];
  let chunkBytes = 0;
  for (const row of rows) {
    const rowBytes = bytes(row);
    if (
      chunk.length > 0 &&
      (chunk.length >= maxRows || chunkBytes + rowBytes > maxBytes)
    ) {
      chunks.push(chunk);
      chunk = [];
      chunkBytes = 0;
    }
    chunk.push(row);
    chunkBytes += rowBytes;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}
