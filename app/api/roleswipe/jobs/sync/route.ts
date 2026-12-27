import { syncExternalJobs } from "@/lib/roleswipe/sync-jobs";
import {
  handleRoleSwipeError,
  jsonNoStore,
  resolveCandidateFromRequest,
} from "@/lib/roleswipe/request-context";

export async function GET(request: Request): Promise<Response> {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return jsonNoStore({ ok: false, error: "Unauthorized" }, 401);
  }

  try {
    const result = await syncExternalJobs();
    return jsonNoStore({ ok: true, ...result }, 200);
  } catch (error) {
    return handleRoleSwipeError("GET /api/roleswipe/jobs/sync", error);
  }
}

export async function POST(request: Request): Promise<Response> {
  const resolved = await resolveCandidateFromRequest(request);
  if (!resolved.ok) {
    return resolved.response;
  }

  try {
    const result = await syncExternalJobs();
    return jsonNoStore({ ok: true, ...result }, 200);
  } catch (error) {
    return handleRoleSwipeError("POST /api/roleswipe/jobs/sync", error);
  }
}