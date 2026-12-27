import { runAutoApplyWorker } from "@/lib/roleswipe/auto-apply-worker";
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
    const result = await runAutoApplyWorker(5);
    return jsonNoStore({ ok: true, ...result }, 200);
  } catch (error) {
    return handleRoleSwipeError("POST /api/roleswipe/auto-apply/run", error);
  }
}