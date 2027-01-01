import type { IncomingMessage, OutgoingHttpHeaders, ServerResponse } from 'node:http';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const brotliAsync = promisify(brotliCompress), gzipAsync = promisify(gzip);
type Encoding = 'br' | 'gzip';
/** A smaller body fits in one network packet either way. */
const MIN_BYTES = 1024;
/** Compressed output is collected in pieces of this size, so a body of many megabytes returns to the event loop tens of times, not thousands. */
const CHUNK = 256 * 1024;

/** The best encoding the client takes; one it gives `q=0` is refused. */
function acceptedEncoding(header = ''): Encoding | undefined {
  const accepted = header.toLowerCase().split(',').filter(part => !/;\s*q=0(?:\.0*)?\s*$/.test(part)).map(part => part.replace(/;.*/, '').trim());
  return (['br', 'gzip'] as const).find(encoding => accepted.includes(encoding));
}

/** Bytes to send, compressed off the event loop and once per encoding, however many clients ask. */
export class Body {
  readonly bytes: Buffer;
  private readonly lasting: boolean;
  private readonly encoded = new Map<Encoding, Promise<Buffer>>();
  /** `lasting` bytes are sent for as long as the host runs, so they are worth more work than a board the next save replaces. */
  constructor(content: string | Buffer, { lasting = false } = {}) {
    this.bytes = typeof content === 'string' ? Buffer.from(content) : content;
    this.lasting = lasting;
  }
  as(encoding: Encoding): Promise<Buffer> {
    let bytes = this.encoded.get(encoding);
    if (!bytes) {
      bytes = encoding === 'br'
        ? brotliAsync(this.bytes, { chunkSize: CHUNK, params: { [constants.BROTLI_PARAM_QUALITY]: this.lasting ? 5 : 1, [constants.BROTLI_PARAM_SIZE_HINT]: this.bytes.length } })
        : gzipAsync(this.bytes, { chunkSize: CHUNK, level: this.lasting ? 6 : 1 });
      this.encoded.set(encoding, bytes);
      // The next client to ask tries again.
      bytes.catch(() => { this.encoded.delete(encoding); });
    }
    return bytes;
  }
}

/** Sends `body` in the best encoding the client takes. `compress: false` is for formats that are compressed already. */
export async function sendBody(request: IncomingMessage, response: ServerResponse, status: number, headers: OutgoingHttpHeaders, body: Body, { compress = true } = {}): Promise<void> {
  const compressible = compress && body.bytes.length >= MIN_BYTES;
  const encoding = compressible ? acceptedEncoding(String(request.headers['accept-encoding'] ?? '')) : undefined;
  // A body that cannot be compressed, for lack of memory, goes out as it is.
  const encoded = encoding && await body.as(encoding).catch(() => undefined);
  // The client may have left while its answer was compressed.
  if (response.destroyed) return;
  const bytes = encoded ?? body.bytes;
  response.writeHead(status, { ...headers, ...compressible ? { Vary: 'Accept-Encoding' } : {}, ...encoded ? { 'Content-Encoding': encoding } : {}, 'Content-Length': bytes.length });
  response.end(bytes);
}

const shared = new WeakMap<object, Body>();
/**
 * The JSON of `value`, made once and dropped with it, so every browser polling one board costs one copy and one compression.
 * Only for a value that is never changed in place, such as what `ProjectStore.peek` returns.
 */
export function sharedJson(value: object): Body {
  let body = shared.get(value);
  if (!body) shared.set(value, body = new Body(JSON.stringify(value)));
  return body;
}
