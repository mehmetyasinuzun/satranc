export const KIND = { ENGINE: 1, REQUEST: 2 };

const BELL = 0;
const HEAD = 1;
const TAIL = 2;
const FRAME = 12;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function createRing(capacity) {
  return { ctl: new SharedArrayBuffer(16), data: new SharedArrayBuffer(capacity) };
}

class Ring {
  constructor({ ctl, data }) {
    this.ctl = new Int32Array(ctl);
    this.data = new Uint8Array(data);
    this.cap = this.data.length;
  }

  copyIn(pos, bytes) {
    const first = Math.min(bytes.length, this.cap - pos);
    this.data.set(bytes.subarray(0, first), pos);
    if (first < bytes.length) this.data.set(bytes.subarray(first), 0);
    return (pos + bytes.length) % this.cap;
  }

  copyOut(pos, length) {
    const out = new Uint8Array(length);
    const first = Math.min(length, this.cap - pos);
    out.set(this.data.subarray(pos, pos + first));
    if (first < length) out.set(this.data.subarray(0, length - first), first);
    return out;
  }
}

export class RingWriter extends Ring {
  write(kind, chan, text) {
    const body = encoder.encode(text);
    const head = Atomics.load(this.ctl, HEAD);
    const tail = Atomics.load(this.ctl, TAIL);
    const used = (head - tail + this.cap) % this.cap;
    if (FRAME + body.length > this.cap - used - 1) return false;
    const header = new Uint8Array(FRAME);
    const view = new DataView(header.buffer);
    view.setUint32(0, body.length, true);
    view.setUint32(4, kind, true);
    view.setUint32(8, chan, true);
    let pos = this.copyIn(head, header);
    pos = this.copyIn(pos, body);
    Atomics.store(this.ctl, HEAD, pos);
    Atomics.add(this.ctl, BELL, 1);
    Atomics.notify(this.ctl, BELL);
    return true;
  }

  fits(text) {
    return FRAME + encoder.encode(text).length < this.cap / 2;
  }
}

export class RingReader extends Ring {
  read() {
    const frames = [];
    let tail = Atomics.load(this.ctl, TAIL);
    const head = Atomics.load(this.ctl, HEAD);
    while (tail !== head) {
      const view = new DataView(this.copyOut(tail, FRAME).buffer);
      const length = view.getUint32(0, true);
      const kind = view.getUint32(4, true);
      const chan = view.getUint32(8, true);
      tail = (tail + FRAME) % this.cap;
      frames.push([kind, chan, decoder.decode(this.copyOut(tail, length))]);
      tail = (tail + length) % this.cap;
    }
    Atomics.store(this.ctl, TAIL, tail);
    return frames;
  }

  poll(timeoutMs) {
    const seen = Atomics.load(this.ctl, BELL);
    const frames = this.read();
    if (frames.length || timeoutMs <= 0) return frames;
    Atomics.wait(this.ctl, BELL, seen, timeoutMs);
    return this.read();
  }
}
