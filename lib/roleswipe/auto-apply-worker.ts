import { prisma } from "@/lib/prisma";

export type WorkerRunResult = {
  processed: number;
  succeeded: number;
  failed: number;
  details: Array<{
    attemptId: string;
    jobId: string;
    status: string;
    reason?: string;
  }>;
};

type AtsProvider = "GREENHOUSE" | "LEVER" | "EXTERNAL";

function detectAtsProvider(url: string): AtsProvider {
  const lower = url.toLowerCase();
  if (lower.includes("boards.greenhouse.io") || lower.includes("job-boards.greenhouse.io")) {
    return "GREENHOUSE";
  }
  if (lower.includes("jobs.lever.co")) {
    return "LEVER";
  }
  return "EXTERNAL";
}

function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "Candidate", lastName: "" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
}

export async function runAutoApplyWorker(limit = 5): Promise<WorkerRunResult> {
  const queuedAttempts = await prisma.autoApplyAttempt.findMany({
    where: { status: "QUEUED" },
    take: limit,
    orderBy: { createdAt: "asc" },
    include: {
      job: true,
      candidate: {
        include: {
          user: {
            select: { email: true },
          },
        },
      },
    },
  });

  const result: WorkerRunResult = {
    processed: 0,
    succeeded: 0,
    failed: 0,
    details: [],
  };

  for (const attempt of queuedAttempts) {
    result.processed += 1;

    // 0. Mark as PROCESSING and increment attempt count
    await prisma.autoApplyAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "PROCESSING",
        attempts: { increment: 1 },
      },
    });

    // 1. Resume check
    if (!attempt.candidate.resumeFileUrl?.trim()) {
      const reason = "Missing resume file URL on candidate profile.";
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: { status: "FAILED", reason },
      });
      result.failed += 1;
      result.details.push({
        attemptId: attempt.id,
        jobId: attempt.jobId,
        status: "FAILED",
        reason,
      });
      continue;
    }

    // 2. Apply URL check
    const applyUrl = attempt.applyUrl || attempt.job.applyUrl;
    if (!applyUrl?.trim()) {
      const reason = "Job apply URL is missing.";
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: { status: "FAILED", reason },
      });
      result.failed += 1;
      result.details.push({
        attemptId: attempt.id,
        jobId: attempt.jobId,
        status: "FAILED",
        reason,
      });
      continue;
    }

    // 3. Detect ATS provider & prepare payload
    const atsProvider = detectAtsProvider(applyUrl);
    const { firstName, lastName } = splitFullName(attempt.candidate.fullName);
    const email = attempt.candidate.user?.email || "";

    const _payload = {
      atsProvider,
      firstName,
      lastName,
      fullName: attempt.candidate.fullName,
      email,
      resumeFileUrl: attempt.candidate.resumeFileUrl,
      resumeFileName: attempt.candidate.resumeFileName,
      applyUrl,
      jobTitle: attempt.job.title,
      company: attempt.job.company,
    };

    // 4. Honest status — never mark SUBMITTED without a real confirmed submission
    const finalStatus: "FAILED" = "FAILED";
    let reason = "";

    if (atsProvider === "GREENHOUSE") {
      reason = "Manual action needed — Greenhouse live POST requires API key or Playwright worker.";
    } else if (atsProvider === "LEVER") {
      reason = "Manual action needed — Lever live POST requires posting token or Playwright worker.";
    } else {
      reason = "Manual action needed — external portal requires browser apply via company site.";
    }

    await prisma.autoApplyAttempt.update({
      where: { id: attempt.id },
      data: {
        status: finalStatus,
        reason,
      },
    });

    result.failed += 1;
    result.details.push({
      attemptId: attempt.id,
      jobId: attempt.jobId,
      status: finalStatus,
      reason,
    });
  }

  return result;
}