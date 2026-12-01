import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { homedir } from "node:os";
import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import type { Pool } from "pg";
import { HttpError } from "./types.js";

const cacheDir = process.env.IMAGE_CACHE_DIR || path.join(homedir(), ".cuiguanjia", ".thumbs");
const generating = new Map<string, Promise<void>>();
const width = 260;
type ImageRow = { id: string; mime_type: string; sha256?: string };

export async function imageBytes(db: Pool, table: "order_attachments" | "reimbursement_proofs", id: string) {
  const row = (await db.query<{ image_bytes: Buffer }>(`SELECT image_bytes FROM ${table} WHERE id=$1`, [id])).rows[0];
  if (!row) throw new HttpError(404, "图片不存在");
  return row.image_bytes;
}

function imgHeaders(res: Response, mime: string, tag: string, cache: string) {
  res.vary("Cookie");
  res.set({ "Content-Type": mime, "Content-Disposition": "inline", ETag: tag,
    "Cache-Control": cache, "X-Content-Type-Options": "nosniff" });
}

async function generate(file: string, load: () => Promise<Buffer>) {
  const { default: sharp } = await import("sharp");
  const bytes = await sharp(await load(), { limitInputPixels: 40_000_000 })
    .rotate().resize({ width, withoutEnlargement: true }).webp({ quality: 78 }).toBuffer();
  await mkdir(cacheDir, { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    await writeFile(temp, bytes, { mode: 0o600 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true }).catch(() => undefined);
  }
}

/** Call only after checking the current actor's access to this immutable image ID. */
export async function sendImage(req: Request, res: Response, row: ImageRow,
  readBytes: () => Promise<Buffer>, immutable = true) {
  const key = createHash("sha256").update(row.sha256 || row.id).digest("hex");
  const cache = immutable ? "private, max-age=604800, immutable" : "private, no-cache";
  let bytes: Promise<Buffer> | undefined;
  const load = () => bytes ??= readBytes();
  let fallback = false;
  if (req.query.variant === "thumb") {
    const version = `webp-v1-${width}-${key}`;
    const file = path.join(cacheDir, version + ".webp");
    try {
      const handle = await open(file, "r").catch(async error => {
        if (error.code !== "ENOENT") throw error;
        let job = generating.get(file);
        if (!job) {
          job = generate(file, load).finally(() => generating.delete(file));
          generating.set(file, job);
        }
        await job;
        return open(file, "r");
      });
      try {
        const { size } = await handle.stat();
        if (!size) throw new Error("Empty thumbnail");
        imgHeaders(res, "image/webp", `"${version}"`, cache);
        if (req.fresh) { res.status(304).end(); return; }
        res.set("Content-Length", String(size));
        if (req.method === "HEAD") { res.end(); return; }
        await pipeline(handle.createReadStream({ autoClose: false }), res);
        return;
      } finally {
        await handle.close().catch(() => undefined);
      }
    } catch {
      if (res.headersSent || res.destroyed) return;
      fallback = true;
      res.removeHeader("Content-Length");
    }
  }
  imgHeaders(res, row.mime_type, `"original-${key}"`, fallback ? "private, no-store" : cache);
  if (req.fresh) { res.status(304).end(); return; }
  res.send(await load());
}
