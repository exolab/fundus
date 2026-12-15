import { plural, type T } from "./i18n";
import type { UploadResult } from "./types";

export interface UploadNotice {
  text: string;
  tone: "info" | "warn" | "error";
}

const ARCHIVE_LEVEL = new Set(["unreadable", "too_large", "empty_archive"]);

interface ArchiveTally {
  name: string;
  added: number;
  duplicate: number;
  unsupported: number;
  encrypted: number;
  failed: number;
}

/** Turns upload results into the notices shown after adding files: one line per zip, one per problem file. */
export function summarizeUpload(results: UploadResult[], t: T): UploadNotice[] {
  const notices: (UploadNotice | ArchiveTally)[] = [];
  const archives = new Map<string, ArchiveTally>();

  for (const r of results) {
    if (r.archive) {
      // Nested zips ("Outer.zip › Inner.zip") count towards the zip the user actually added.
      const name = r.archive.split(" › ")[0];
      let tally = archives.get(name);
      if (!tally) {
        tally = { name, added: 0, duplicate: 0, unsupported: 0, encrypted: 0, failed: 0 };
        archives.set(name, tally);
        notices.push(tally);
      }
      if (r.error === "unsupported") tally.unsupported++;
      else if (r.error === "encrypted") tally.encrypted++;
      else if (r.error) tally.failed++;
      else if (r.duplicate) tally.duplicate++;
      else if (r.document) tally.added++;
      continue;
    }

    const name = r.filename;
    if (r.error && ARCHIVE_LEVEL.has(r.error) && name.toLowerCase().endsWith(".zip")) {
      notices.push({ text: t(`upload.zip.${r.error}`, { name }), tone: "error" });
    } else if (r.error === "unsupported") {
      notices.push({ text: t("upload.unsupported", { name }), tone: "warn" });
    } else if (r.error) {
      notices.push({ text: t("upload.notAdded", { name }), tone: "warn" });
    } else if (r.duplicate) {
      notices.push({ text: t("upload.duplicate", { name }), tone: "info" });
    }
  }

  return notices.map((n) => ("text" in n ? n : archiveNotice(n, t)));
}

function archiveNotice(a: ArchiveTally, t: T): UploadNotice {
  const parts: string[] = [];
  if (a.added > 0) parts.push(plural(t, "upload.zip.added", a.added));
  else if (a.duplicate === 0) parts.push(t("upload.zip.none"));
  if (a.duplicate > 0) parts.push(plural(t, "upload.zip.duplicate", a.duplicate));
  if (a.unsupported > 0) parts.push(plural(t, "upload.zip.unsupported", a.unsupported));
  if (a.encrypted > 0) parts.push(plural(t, "upload.zip.encrypted", a.encrypted));
  if (a.failed > 0) parts.push(plural(t, "upload.zip.failed", a.failed));
  const skipped = a.unsupported + a.encrypted + a.failed;
  return { text: t("upload.zip.summary", { name: a.name, parts: parts.join(", ") }), tone: skipped > 0 ? "warn" : "info" };
}
