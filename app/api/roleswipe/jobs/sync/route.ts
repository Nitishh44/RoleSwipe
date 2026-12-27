import { syncExternalJobs } from "@/lib/roleswipe/sync-jobs";
import {
  handleRoleSwipeError,
  jsonNoStore,
  resolveCandidateFromRequest,
} from "@/lib/roleswipe/request-context";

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