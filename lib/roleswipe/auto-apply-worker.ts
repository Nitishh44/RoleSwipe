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

export async function runAutoApplyWorker(limit = 5): Promise<WorkerRunResult> {
  const queuedAttempts = await prisma.autoApplyAttempt.findMany({
    where: { status: "QUEUED" },
    take: limit,
    orderBy: { createdAt: "asc" },
    include: {
      job: true,
      candidate: true,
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

    // 1. Resume check
    if (!attempt.candidate.resumeFileUrl?.trim()) {
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          reason: "Missing resume file URL on candidate profile.",
        },
      });
      result.failed += 1;
      result.details.push({
        attemptId: attempt.id,
        jobId: attempt.jobId,
        status: "FAILED",
        reason: "Missing resume file URL",
      });
      continue;
    }

    // 2. Apply URL check
    const applyUrl = attempt.applyUrl || attempt.job.applyUrl;
    if (!applyUrl?.trim()) {
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          reason: "Job apply URL is missing.",
        },
      });
      result.failed += 1;
      result.details.push({
        attemptId: attempt.id,
        jobId: attempt.jobId,
        status: "FAILED",
        reason: "Missing apply URL",
      });
      continue;
    }

    // 3. Dry-run payload (Phase 2 mein yahan Playwright / ATS submission aayega)
    const _payload = {
      fullName: attempt.candidate.fullName,
      resumeFileUrl: attempt.candidate.resumeFileUrl,
      resumeFileName: attempt.candidate.resumeFileName,
      applyUrl,
      jobTitle: attempt.job.title,
      company: attempt.job.company,
    };

    // Abhi dry-run mein status ko FAILED/READY ya SUBMITTED ki jagah log karke verify karenge
    await prisma.autoApplyAttempt.update({
      where: { id: attempt.id },
      data: {
        status: "SUBMITTED",
        reason: "Dry-run: payload validated and ready for submission.",
      },
    });

    result.succeeded += 1;
    result.details.push({
      attemptId: attempt.id,
      jobId: attempt.jobId,
      status: "SUBMITTED",
    });
  }

  return result;
}