import type { FileHandle } from 'node:fs/promises';
import type { Stats } from 'node:fs';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

/** Bounded compressed bytes, validated against the freshly opened file on every request. */
export class CompressedAssets {
  private entries = new Map<string, { revision: string; body: Buffer }>();
  private pending = new Map<string, Promise<Buffer>>();
  private bytes = 0;
  private readonly maxBytes: number;
  private readonly maxFileBytes: number;
  private readonly maxEntries: number;

  constructor(maxBytes = 32 * 1024 * 1024, maxFileBytes = 8 * 1024 * 1024, maxEntries = 128) {
    this.maxBytes = maxBytes;
    this.maxFileBytes = maxFileBytes;
    this.maxEntries = maxEntries;
  }

  async get(file: string, handle: FileHandle, stats: Stats): Promise<Buffer | undefined> {
    if (stats.size > this.maxFileBytes) return undefined;
    const revision = [stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs].join(':');
    const cached = this.entries.get(file);
    if (cached) {
      this.entries.delete(file);
      if (cached.revision === revision) {
        this.entries.set(file, cached);
        return cached.body;
      }
      this.bytes -= cached.body.length;
    }
    const key = file + '\0' + revision;
    const pending = this.pending.get(key);
    if (pending) return pending;
    // Under a burst of distinct assets, stream directly instead of growing an unbounded work queue.
    if (this.pending.size >= 4) return undefined;
    const work = this.compress(handle).then(body => {
      if (body.length <= this.maxBytes && this.maxEntries > 0) {
        const previous = this.entries.get(file);
        if (previous) { this.bytes -= previous.body.length; this.entries.delete(file); }
        while (this.entries.size && (this.bytes + body.length > this.maxBytes || this.entries.size >= this.maxEntries)) {
          const oldest = this.entries.keys().next().value!;
          this.bytes -= this.entries.get(oldest)!.body.length;
          this.entries.delete(oldest);
        }
        this.entries.set(file, { revision, body }); this.bytes += body.length;
      }
      return body;
    }).finally(() => this.pending.delete(key));
    this.pending.set(key, work);
    return work;
  }

  private async compress(handle: FileHandle): Promise<Buffer> {
    const chunks: Buffer[] = [];
    await pipeline(handle.createReadStream({ autoClose: false }), createGzip({ level: 1 }), new Writable({
      write(chunk: Buffer, _encoding, done) { chunks.push(chunk); done(); },
    }));
    return Buffer.concat(chunks);
  }
}
