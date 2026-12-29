import { prisma } from "@/lib/prisma";
import {
  LIVE_JOB_BOARDS,
  getBoardApiUrl,
  parseAshbyJobs,
  parseGreenhouseJobs,
  parseJSearchJobs,
  parseLeverJobs,
  parseRemotiveJobs,
  type NormalizedLiveJob,
} from "./job-boards";

type SyncResult = {
  fetched: number;
  upserted: number;
  skipped: number;
  sources: Record<string, number>;
  errors: string[];
};

export async function syncExternalJobs(): Promise<SyncResult> {
  const now = new Date();
  const sources: Record<string, number> = {};
  const errors: string[] = [];
  const allJobs: NormalizedLiveJob[] = [];

  for (const board of LIVE_JOB_BOARDS) {
    try {
      const url = getBoardApiUrl(board);
      const headers: HeadersInit = {};

      if (board.provider === "jsearch") {
        const apiKey = process.env.RAPIDAPI_KEY || process.env.JSEARCH_API_KEY;
        if (!apiKey) {
          errors.push(`jsearch:${board.slug} skipped (missing RAPIDAPI_KEY)`);
          continue;
        }
        headers["x-rapidapi-key"] = apiKey;
        headers["x-rapidapi-host"] = "jsearch.p.rapidapi.com";
      }

      const res = await fetch(url, { cache: "no-store", headers });
      if (!res.ok) {
        errors.push(`${board.provider}:${board.slug} HTTP ${res.status}`);
        continue;
      }

      const payload = await res.json();
      let parsed: { rawCount: number; jobs: NormalizedLiveJob[] };

      if (board.provider === "greenhouse") {
        parsed = parseGreenhouseJobs(payload, board);
      } else if (board.provider === "ashby") {
        parsed = parseAshbyJobs(payload, board);
      } else if (board.provider === "lever") {
        parsed = parseLeverJobs(payload, board);
      } else if (board.provider === "remotive") {
        parsed = parseRemotiveJobs(payload, board);
      } else {
        parsed = parseJSearchJobs(payload, board);
      }

      sources[`${board.provider}:${board.slug}`] = parsed.jobs.length;
      allJobs.push(...parsed.jobs);
    } catch (err) {
      errors.push(
        `${board.provider}:${board.slug} failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  let upserted = 0;
  let skipped = 0;

  for (const job of allJobs) {
    if (!job.title || !job.company || !job.applyUrl) {
      skipped += 1;
      continue;
    }

    await prisma.jobRole.upsert({
      where: { externalId: job.externalId },
      create: {
        externalId: job.externalId,
        title: job.title,
        company: job.company,
        companyTagline: job.companyTagline,
        location: job.location,
        workMode: job.workMode,
        salaryText: job.salaryText,
        minLpa: job.minLpa,
        maxLpa: job.maxLpa,
        eligibleBatches: job.eligibleBatches,
        eligibleDegrees: job.eligibleDegrees,
        requiredSkills: job.requiredSkills,
        experienceLabel: job.experienceLabel,
        isFresherFriendly: job.isFresherFriendly,
        hiddenExpFlag: job.hiddenExpFlag,
        description: job.description,
        applyUrl: job.applyUrl,
        source: "ATS_SYNC",
        isActive: true,
        postedAt: job.postedAt,
        lastSeenAt: now,
      },
      update: {
        title: job.title,
        company: job.company,
        companyTagline: job.companyTagline,
        location: job.location,
        workMode: job.workMode,
        salaryText: job.salaryText,
        minLpa: job.minLpa,
        maxLpa: job.maxLpa,
        eligibleBatches: job.eligibleBatches,
        eligibleDegrees: job.eligibleDegrees,
        requiredSkills: job.requiredSkills,
        experienceLabel: job.experienceLabel,
        isFresherFriendly: job.isFresherFriendly,
        hiddenExpFlag: job.hiddenExpFlag,
        description: job.description,
        applyUrl: job.applyUrl,
        isActive: true,
        lastSeenAt: now,
      },
    });
    upserted += 1;
  }

  return {
    fetched: allJobs.length,
    upserted,
    skipped,
    sources,
    errors,
  };
}