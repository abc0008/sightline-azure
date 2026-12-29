/* What this server can do for the person asking. host.js reads it once when the page opens. */
import { reply, userId } from "@/lib/http";
import { provider } from "@/lib/settings";

export const dynamic = "force-dynamic";

export function GET(req: Request) {
  const id = userId(req);
  return reply({ app: "sightline", signedIn: id !== null, claude: id !== null && provider() !== null, claudeConfigured: provider() !== null });
}
