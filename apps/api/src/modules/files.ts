import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { isPublicUpload, uploadsRoot, verifyFileLink } from "../uploads.js";

const contentTypes: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

/**
 * Serves uploaded files. Profile photos are public; every other file needs a
 * signed, unexpired link issued by fileUrl() in an authenticated API response.
 */
export function registerFileDownloads(app: FastifyInstance) {
  app.get("/uploads/*", async (request, reply) => {
    const raw = (request.params as { "*": string })["*"] ?? "";
    const relative = path.posix.normalize(decodeURIComponent(raw)).replace(/^\/+/, "");
    if (!relative || relative.startsWith("..") || relative.includes("\0")) {
      return reply.status(404).send({ error: "not_found", message: "File was not found" });
    }
    const query = request.query as { exp?: unknown; sig?: unknown };
    if (!isPublicUpload(relative) && !verifyFileLink(relative, query.exp, query.sig)) {
      return reply.status(403).send({ error: "forbidden", message: "This file link is missing or has expired. Reopen the page to get a new link." });
    }
    const absolute = path.join(uploadsRoot(), relative);
    if (!absolute.startsWith(uploadsRoot() + path.sep)) {
      return reply.status(404).send({ error: "not_found", message: "File was not found" });
    }
    const info = await stat(absolute).catch(() => null);
    if (!info?.isFile()) return reply.status(404).send({ error: "not_found", message: "File was not found" });
    reply
      .header("Content-Type", contentTypes[path.extname(absolute).toLowerCase()] ?? "application/octet-stream")
      .header("Content-Length", String(info.size))
      .header("Cache-Control", isPublicUpload(relative) ? "public, max-age=300" : "private, no-store")
      .header("X-Content-Type-Options", "nosniff");
    return reply.send(createReadStream(absolute));
  });
}
