/* What this server can do for the person asking. host.js reads it once when the page opens. */
import { pageId, reply, userId } from "@/lib/http";
import { provider } from "@/lib/settings";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const id = userId(req);
  return reply({ app: "sightline", signedIn: id !== null, user: id === null ? null : pageId(id), claude: id !== null && provider() !== null, claudeConfigured: provider() !== null });
}
