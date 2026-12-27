import { prisma } from "@/lib/prisma";

export type AutoApplyBlockReason =
  | "JOB_NOT_FOUND"
  | "JOB_INACTIVE"
  | "JOB_EXPIRED"
  | "MISSING_APPLY_URL"
  | "INVALID_APPLY_URL"
  | "ALREADY_APPLIED";

export type AutoApplyEligibility =
  | {
      eligible: true;
      job: {
        id: string;
        title: string;
        company: string;
        applyUrl: string;
        source: string;
      };
    }
  | {
      eligible: false;
      reason: AutoApplyBlockReason;
      message: string;
    };

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export async function checkAutoApplyEligibility(
  candidateId: string,
  jobId: string,
): Promise<AutoApplyEligibility> {
  const [job, existingSaved] = await Promise.all([
    prisma.jobRole.findUnique({
      where: { id: jobId },
      select: {
        id: true,
        title: true,
        company: true,
        applyUrl: true,
        source: true,
        isActive: true,
        expiresAt: true,
      },
    }),
    prisma.savedJob.findUnique({
      where: {
        candidateId_jobId: { candidateId, jobId },
      },
      select: { status: true },
    }),
  ]);

  if (!job) {
    return {
      eligible: false,
      reason: "JOB_NOT_FOUND",
      message: "Job listing no longer exists.",
    };
  }

  if (!job.isActive) {
    return {
      eligible: false,
      reason: "JOB_INACTIVE",
      message: "This job is closed or inactive.",
    };
  }

  const now = new Date();
  if (job.expiresAt && job.expiresAt.getTime() <= now.getTime()) {
    // Lazily flip to inactive so future queries skip it immediately.
    await prisma.jobRole.update({
      where: { id: job.id },
      data: { isActive: false },
    });

    return {
      eligible: false,
      reason: "JOB_EXPIRED",
      message: "This job has already expired.",
    };
  }

  const trimmedUrl = job.applyUrl.trim();
  if (!trimmedUrl) {
    return {
      eligible: false,
      reason: "MISSING_APPLY_URL",
      message: "This job does not have an apply link.",
    };
  }

  if (!isValidHttpUrl(trimmedUrl)) {
    return {
      eligible: false,
      reason: "INVALID_APPLY_URL",
      message: "This job's apply link is invalid.",
    };
  }

  if (existingSaved?.status === "APPLIED") {
    return {
      eligible: false,
      reason: "ALREADY_APPLIED",
      message: "You have already applied to this job.",
    };
  }

  return {
    eligible: true,
    job: {
      id: job.id,
      title: job.title,
      company: job.company,
      applyUrl: trimmedUrl,
      source: job.source,
    },
  };
}