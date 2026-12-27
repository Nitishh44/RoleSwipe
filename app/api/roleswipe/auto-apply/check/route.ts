import {
  asOptionalString,
  handleRoleSwipeError,
  jsonNoStore,
  readJsonObject,
  resolveCandidateFromRequest,
} from "@/lib/roleswipe/request-context";
import { checkAutoApplyEligibility } from "@/lib/roleswipe/auto-apply-guard";

export async function POST(request: Request): Promise<Response> {
  const resolved = await resolveCandidateFromRequest(request);
  if (!resolved.ok) {
    return resolved.response;
  }

  const body = await readJsonObject(request);
  if (!body) {
    return jsonNoStore({ error: "Invalid JSON body." }, 400);
  }

  const jobId = asOptionalString(body.jobId)?.trim();
  if (!jobId) {
    return jsonNoStore({ error: "jobId is required." }, 400);
  }

  try {
    const result = await checkAutoApplyEligibility(
      resolved.value.candidate.id,
      jobId,
    );
    return jsonNoStore(result, result.eligible ? 200 : 409);
  } catch (error) {
    return handleRoleSwipeError(
      "POST /api/roleswipe/auto-apply/check",
      error,
    );
  }
}