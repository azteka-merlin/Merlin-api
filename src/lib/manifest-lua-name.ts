import { HTTPException } from 'hono/http-exception';

const decoder = new TextDecoder();
const encoder = new TextEncoder();
const invalid = () => { throw new HTTPException(502, { message: 'Não foi possível preparar o Lua principal deste jogo.' }); };

/** Rewrite ZIP names and offsets only; compressed payloads and descriptors stay intact. */
export function normalizeManifestLuaName(bytes: Uint8Array, appId: string): ReadableStream<Uint8Array> {
  if (!/^[1-9]\d*$/.test(appId)) invalid();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const check = (offset: number, size: number) => {
    if (!Number.isSafeInteger(offset) || offset < 0 || offset + size > bytes.length) invalid();
  };
  const u16 = (offset: number) => { check(offset, 2); return view.getUint16(offset, true); };
  const u32 = (offset: number) => { check(offset, 4); return view.getUint32(offset, true); };
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65557); offset--) {
    if (u32(offset) === 0x06054b50 && offset + 22 + u16(offset + 20) === bytes.length) { end = offset; break; }
  }
  if (end < 0 || u16(end + 4) || u16(end + 6)) invalid();
  const count = u16(end + 10), centralSize = u32(end + 12), centralStart = u32(end + 16);
  if (count === 65535 || centralStart === 0xffffffff || centralSize === 0xffffffff || u16(end + 8) !== count || centralStart + centralSize !== end) invalid();
  type Entry = { central: number; centralEnd: number; offset: number; name: string; nameSize: number; newName?: Uint8Array; newOffset?: number };
  const entries: Entry[] = [];
  let cursor = centralStart;
  for (let index = 0; index < count; index++) {
    check(cursor, 46);
    if (u32(cursor) !== 0x02014b50 || u16(cursor + 34)) invalid();
    const nameSize = u16(cursor + 28);
    const centralEnd = cursor + 46 + nameSize + u16(cursor + 30) + u16(cursor + 32);
    check(cursor, centralEnd - cursor);
    if (centralEnd > end) invalid();
    const offset = u32(cursor + 42);
    if (offset === 0xffffffff || offset >= centralStart || u32(cursor + 20) === 0xffffffff || u32(cursor + 24) === 0xffffffff) invalid();
    const name = decoder.decode(bytes.subarray(cursor + 46, cursor + 46 + nameSize)).replace(/\\/g, '/');
    entries.push({ central: cursor, centralEnd, offset, name, nameSize });
    cursor = centralEnd;
  }
  if (cursor !== end) invalid();
  const luas = entries.filter(entry => /\.lua$/i.test(entry.name));
  if (!luas.length) return new Response(bytes as BodyInit).body!;
  const base = (name: string) => name.slice(name.lastIndexOf('/') + 1);
  const canonical = `${appId}.lua`;
  const matching = luas.filter(entry => new RegExp(`^${appId}(?:_\\d+)?\\.lua$`, 'i').test(base(entry.name)));
  // A single arbitrary Lua is unambiguous. Never guess among unrelated Lua files.
  const candidates = matching.length ? matching : luas.length === 1 && !/^\d+(?:_\d+)?\.lua$/i.test(base(luas[0]!.name)) ? luas : [];
  if (candidates.length !== 1) invalid();
  const target = candidates[0]!;
  if (base(target.name) === canonical) return new Response(bytes as BodyInit).body!;
  if (luas.some(entry => entry !== target && base(entry.name).toLowerCase() === canonical)) invalid();
  target.newName = encoder.encode(target.name.slice(0, target.name.lastIndexOf('/') + 1) + canonical);

  // Filename-related Unicode extras would override the renamed header in some readers.
  const cleanExtra = (start: number, size: number): Uint8Array => {
    const chunks: Uint8Array[] = [];
    for (let p = start; p < start + size;) {
      if (p + 4 > start + size) invalid();
      const length = 4 + u16(p + 2);
      if (p + length > start + size) invalid();
      if (u16(p) !== 0x7075) chunks.push(bytes.subarray(p, p + length));
      p += length;
    }
    const output = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
    let p = 0; for (const chunk of chunks) { output.set(chunk, p); p += chunk.length; }
    return output;
  };
  const chunks: Uint8Array[] = [];
  let outputSize = 0;
  const append = (part: Uint8Array) => { chunks.push(part); outputSize += part.length; };
  let inputCursor = 0;
  for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
    if (entry.offset < inputCursor || u32(entry.offset) !== 0x04034b50) invalid();
    const localNameSize = u16(entry.offset + 26), extraSize = u16(entry.offset + 28);
    const dataStart = entry.offset + 30 + localNameSize + extraSize;
    if (dataStart > centralStart) invalid();
    if (localNameSize !== entry.nameSize || !bytes.subarray(entry.offset + 30, entry.offset + 30 + localNameSize)
      .every((value, index) => value === bytes[entry.central + 46 + index])) invalid();
    append(bytes.subarray(inputCursor, entry.offset));
    entry.newOffset = outputSize;
    if (entry.newName) {
      const header = new Uint8Array(bytes.subarray(entry.offset, entry.offset + 30));
      const extra = cleanExtra(entry.offset + 30 + localNameSize, extraSize);
      const h = new DataView(header.buffer);
      h.setUint16(6, h.getUint16(6, true) | 0x800, true);
      h.setUint16(26, entry.newName.length, true); h.setUint16(28, extra.length, true);
      append(header); append(entry.newName); append(extra);
    } else append(bytes.subarray(entry.offset, dataStart));
    inputCursor = dataStart;
  }
  append(bytes.subarray(inputCursor, centralStart));
  const newCentralStart = outputSize;
  for (const entry of entries) {
    const header = new Uint8Array(bytes.subarray(entry.central, entry.central + 46));
    const h = new DataView(header.buffer);
    h.setUint32(42, entry.newOffset!, true);
    if (entry.newName) {
      const extra = cleanExtra(entry.central + 46 + entry.nameSize, u16(entry.central + 30));
      h.setUint16(8, h.getUint16(8, true) | 0x800, true);
      h.setUint16(28, entry.newName.length, true); h.setUint16(30, extra.length, true);
      append(header); append(entry.newName); append(extra);
      append(bytes.subarray(entry.centralEnd - u16(entry.central + 32), entry.centralEnd));
    } else { append(header); append(bytes.subarray(entry.central + 46, entry.centralEnd)); }
  }
  const trailer = new Uint8Array(bytes.subarray(end));
  const t = new DataView(trailer.buffer);
  t.setUint32(12, outputSize - newCentralStart, true); t.setUint32(16, newCentralStart, true);
  append(trailer);
  let index = 0;
  return new ReadableStream({ pull(controller) {
    if (index === chunks.length) controller.close(); else controller.enqueue(chunks[index++]!);
  } });
}
