import { prisma } from "@/lib/prisma";
import { checkAutoApplyEligibility } from "@/lib/roleswipe/auto-apply-guard";
import {
  asOptionalString,
  handleRoleSwipeError,
  jsonNoStore,
  readJsonObject,
  resolveCandidateFromRequest,
} from "@/lib/roleswipe/request-context";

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

  const candidateId = resolved.value.candidate.id;
  const candidate = resolved.value.candidate;

  if (!candidate.resumeFileUrl.trim()) {
    return jsonNoStore(
      {
        queued: false,
        reason: "MISSING_RESUME",
        message:
          "Please upload your resume in your profile before using Auto-Apply.",
      },
      400,
    );
  }

  try {
    const eligibility = await checkAutoApplyEligibility(candidateId, jobId);

    if (!eligibility.eligible) {
      const status =
        eligibility.reason === "JOB_EXPIRED" ? "EXPIRED" : "SKIPPED";

      const attempt = await prisma.autoApplyAttempt.upsert({
        where: {
          candidateId_jobId: { candidateId, jobId },
        },
        update: {
          status,
          reason: eligibility.message,
        },
        create: {
          candidateId,
          jobId,
          status,
          reason: eligibility.message,
        },
      });

      return jsonNoStore(
        {
          queued: false,
          reason: eligibility.reason,
          message: eligibility.message,
          attempt,
        },
        409,
      );
    }

    const attempt = await prisma.autoApplyAttempt.upsert({
      where: {
        candidateId_jobId: { candidateId, jobId },
      },
      update: {
        status: "QUEUED",
        reason: null,
        applyUrl: eligibility.job.applyUrl,
      },
      create: {
        candidateId,
        jobId,
        status: "QUEUED",
        applyUrl: eligibility.job.applyUrl,
      },
    });

    return jsonNoStore({ queued: true, attempt }, 201);
  } catch (error) {
    return handleRoleSwipeError(
      "POST /api/roleswipe/auto-apply/queue",
      error,
    );
  }
}
export async function GET(request: Request): Promise<Response> {
  const resolved = await resolveCandidateFromRequest(request);
  if (!resolved.ok) {
    return resolved.response;
  }

  try {
    const attempts = await prisma.autoApplyAttempt.findMany({
      where: { candidateId: resolved.value.candidate.id },
      orderBy: { updatedAt: "desc" },
      include: {
        job: {
          select: {
            id: true,
            title: true,
            company: true,
            location: true,
            workMode: true,
            applyUrl: true,
            expiresAt: true,
            isActive: true,
          },
        },
      },
    });

    return jsonNoStore({ attempts }, 200);
  } catch (error) {
    return handleRoleSwipeError(
      "GET /api/roleswipe/auto-apply/queue",
      error,
    );
  }
}