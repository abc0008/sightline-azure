import { fail, HttpError, isObject, readJson, reply, requireUser } from "@/lib/http";
import { deleteDoc, putDoc } from "@/lib/store";

export const dynamic = "force-dynamic";
const MAX_BYTES = 8 * 1024 * 1024;
type Ctx = { params: Promise<{ id: string }> };

export async function PUT(req: Request, { params }: Ctx) {
  try {
    const user = requireUser(req);
    const data = await readJson(req, MAX_BYTES);
    if (!isObject(data)) throw new HttpError(400, "invalid_argument");
    await putDoc(user, (await params).id, data);
    return reply({ ok: true });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Ctx) {
  try {
    await deleteDoc(requireUser(req), (await params).id);
    return reply({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
