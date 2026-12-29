/*
 * Each user's saved reports, settings and brand kit, one JSON file per document.
 * A report's file has its findings and settings, never the rows of the workbook.
 * To use a database instead, keep these three functions and replace what is inside them.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "./http";
import { dataDir } from "./settings";

const ID = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_DOCS = 200;

const folder = (user: string) => path.join(dataDir(), "users", createHash("sha256").update(user).digest("hex"));
function file(user: string, id: string) {
  if (!ID.test(id)) throw new HttpError(400, "invalid_argument");
  return path.join(folder(user), `${id}.json`);
}
const missing = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";

async function names(user: string) {
  try {
    return (await readdir(folder(user))).filter((n) => n.endsWith(".json"));
  } catch (e) {
    if (missing(e)) return [];
    throw e;
  }
}

export async function listDocs(user: string): Promise<{ id: string; data: unknown }[]> {
  const docs = await Promise.all(
    (await names(user)).map(async (n) => {
      try {
        return { id: n.slice(0, -5), data: JSON.parse(await readFile(path.join(folder(user), n), "utf8")) as unknown };
      } catch (e) {
        if (!missing(e)) console.error("[sightline] a saved document could not be read:", n);
        return null;
      }
    }),
  );
  return docs.filter((d) => d !== null);
}

export async function putDoc(user: string, id: string, data: unknown) {
  const target = file(user, id);
  const have = await names(user);
  if (have.length >= MAX_DOCS && !have.includes(`${id}.json`)) throw new HttpError(507, "quota_exceeded");
  await mkdir(folder(user), { recursive: true });
  const draft = `${target}.${randomUUID()}.tmp`; // written beside, then moved, so a reader never sees half a file
  try {
    await writeFile(draft, JSON.stringify(data), { mode: 0o600 });
    await rename(draft, target);
  } catch (e) {
    await rm(draft, { force: true });
    throw e;
  }
}

export async function deleteDoc(user: string, id: string) {
  await rm(file(user, id), { force: true });
}
