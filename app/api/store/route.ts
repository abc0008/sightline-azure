import { fail, reply, requireUser } from "@/lib/http";
import { listDocs } from "@/lib/store";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    return reply({ docs: await listDocs(requireUser(req)) });
  } catch (e) {
    return fail(e);
  }
}
