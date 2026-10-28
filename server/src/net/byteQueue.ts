/** Segmented receive buffer: partial packets do not recopy the entire accumulated payload. */
export class ByteQueue {
  private chunks: (Buffer | undefined)[] = [];
  private head = 0;
  private offset = 0;
  length = 0;

  append(chunk: Buffer): void {
    if (!chunk.length) return;
    this.chunks.push(chunk); this.length += chunk.length;
  }

  peek(size: number): Buffer {
    if (!Number.isInteger(size) || size < 0 || size > this.length) throw new RangeError('Receive buffer underflow');
    if (size === 0) return Buffer.alloc(0);
    const first = this.chunks[this.head]!;
    if (first.length - this.offset >= size) return first.subarray(this.offset, this.offset + size);
    const result = Buffer.allocUnsafe(size);
    let written = 0, index = this.head, offset = this.offset;
    while (written < size) {
      const chunk = this.chunks[index++]!;
      const count = Math.min(chunk.length - offset, size - written);
      chunk.copy(result, written, offset, offset + count);
      written += count; offset = 0;
    }
    return result;
  }

  read(size: number): Buffer {
    const result = this.peek(size); this.discard(size); return result;
  }

  discard(size: number): void {
    if (!Number.isInteger(size) || size < 0 || size > this.length) throw new RangeError('Receive buffer underflow');
    this.length -= size;
    while (size > 0) {
      const remaining = this.chunks[this.head]!.length - this.offset;
      if (size < remaining) { this.offset += size; break; }
      size -= remaining; this.chunks[this.head++] = undefined; this.offset = 0;
    }
    if (!this.length) this.clear();
    else if (this.head >= 1024 && this.head * 2 >= this.chunks.length) {
      this.chunks = this.chunks.slice(this.head); this.head = 0;
    }
  }

  clear(): void { this.chunks = []; this.head = 0; this.offset = 0; this.length = 0; }
}
