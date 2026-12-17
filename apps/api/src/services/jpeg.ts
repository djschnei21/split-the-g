import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE_PX } from "@split-the-g/shared";
import { MAX_IMAGE_PIXELS } from "../limits.js";
import { CommandError } from "./commands.js";

export function inspectJpeg(body: Buffer): void {
  if (body.length === 0) throw new CommandError("INVALID_IMAGE");
  if (body.length > MAX_IMAGE_BYTES) throw new CommandError("INVALID_IMAGE", 413);
  if (body[0] !== 0xff || body[1] !== 0xd8 || body.at(-2) !== 0xff || body.at(-1) !== 0xd9) {
    throw new CommandError("INVALID_IMAGE");
  }
  let frames = 0;
  let sawScan = false;
  let i = 2;
  while (i < body.length - 1) {
    if (body[i] !== 0xff) throw new CommandError("INVALID_IMAGE");
    while (body[i] === 0xff) i += 1;
    const marker = body[i];
    if (marker === undefined) throw new CommandError("INVALID_IMAGE");
    i += 1;
    if (marker === 0xd9) break;
    if (marker === 0x00 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (i + 1 >= body.length) throw new CommandError("INVALID_IMAGE");
    const length = ((body[i] ?? 0) << 8) | (body[i + 1] ?? 0);
    if (length < 2 || i + length > body.length) throw new CommandError("INVALID_IMAGE");
    if (marker === 0xfe) throw new CommandError("INVALID_IMAGE");
    if (marker === 0xe1) {
      const text = body.subarray(i + 2, i + length).toString("latin1");
      if (text.includes("Exif") || text.includes("http://ns.adobe.com/xap")) {
        throw new CommandError("INVALID_IMAGE");
      }
    }
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      frames += 1;
      const height = ((body[i + 3] ?? 0) << 8) | (body[i + 4] ?? 0);
      const width = ((body[i + 5] ?? 0) << 8) | (body[i + 6] ?? 0);
      if (height < 1 || width < 1 || height > MAX_IMAGE_EDGE_PX || width > MAX_IMAGE_EDGE_PX || height * width > MAX_IMAGE_PIXELS) {
        throw new CommandError("INVALID_IMAGE");
      }
    }
    if (marker === 0xda) {
      sawScan = true;
      i += length;
      while (i < body.length - 1) {
        if (body[i] === 0xff) {
          const next = body[i + 1];
          if (next === 0x00) {
            i += 2;
            continue;
          }
          if (next === 0xd9) {
            if (frames !== 1) throw new CommandError("INVALID_IMAGE");
            return;
          }
          break;
        }
        i += 1;
      }
      continue;
    }
    i += length;
  }
  if (frames !== 1 || !sawScan) throw new CommandError("INVALID_IMAGE");
}
