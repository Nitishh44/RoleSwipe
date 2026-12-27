import { prisma } from "@/lib/prisma";
import type { WorkMode } from "@/generated/prisma/client";

type SyncResult = {
  fetched: number;
  upserted: number;
  skipped: number;
  sources: {
    remotive: number;
    arbeitnow: number;
  };
};

const SKILL_KEYWORDS = [
  "javascript", "typescript", "react", "next.js", "node.js", "express",
  "python", "java", "sql", "postgresql", "mysql", "mongodb", "redis",
  "prisma", "docker", "aws", "git", "html", "css", "tailwind",
  "excel", "power bi", "tableau", "figma", "seo", "sales", "crm",
];

function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
}

function extractSkills(text: string): string[] {
  const lower = text.toLowerCase();
  return SKILL_KEYWORDS.filter((kw) => lower.includes(kw));
}

function detectExperience(text: string): {
  isFresherFriendly: boolean;
  hiddenExpFlag: boolean;
  experienceLabel: string;
} {
  const lower = text.toLowerCase();
  const highExpMatch = lower.match(/\b([3-9]|1[0-9])\s*\+?\s*(?:years?|yrs?)\b/);
  const twoYrMatch = lower.match(/\b2\s*\+?\s*(?:years?|yrs?)\b/);

  if (highExpMatch) {
    return {
      isFresherFriendly: false,
      hiddenExpFlag: true,
      experienceLabel: `${highExpMatch[1]}+ yrs`,
    };
  }
  if (twoYrMatch) {
    return {
      isFresherFriendly: false,
      hiddenExpFlag: true,
      experienceLabel: "2+ yrs",
    };
  }
  return {
    isFresherFriendly: true,
    hiddenExpFlag: false,
    experienceLabel: "Fresher / 0–1 yr",
  };
}

function detectWorkMode(location: string, remoteFlag?: boolean): WorkMode {
  const lower = location.toLowerCase();
  if (remoteFlag || lower.includes("remote") || lower.includes("anywhere")) {
    return "REMOTE";
  }
  if (lower.includes("hybrid")) return "HYBRID";
  return "ONSITE";
}

type NormalizedJob = {
  externalId: string;
  title: string;
  company: string;
  location: string;
  workMode: WorkMode;
  salaryText: string;
  description: string;
  applyUrl: string;
  postedAt: Date | null;
};

async function fetchRemotiveJobs(): Promise<NormalizedJob[]> {
  try {
    const res = await fetch("https://remotive.com/api/remote-jobs?limit=120", {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      jobs?: Array<{
        id: number;
        title: string;
        company_name: string;
        candidate_required_location?: string;
        salary?: string;
        description?: string;
        url: string;
        publication_date?: string;
      }>;
    };
    if (!Array.isArray(data.jobs)) return [];

    return data.jobs.map((job) => ({
      externalId: `remotive-${job.id}`,
      title: job.title.trim(),
      company: job.company_name.trim(),
      location: job.candidate_required_location?.trim() || "Remote",
      workMode: "REMOTE",
      salaryText: job.salary?.trim() || "Not disclosed",
      description: stripHtml(job.description || job.title),
      applyUrl: job.url,
      postedAt: job.publication_date ? new Date(job.publication_date) : null,
    }));
  } catch {
    return [];
  }
}

async function fetchArbeitnowJobs(): Promise<NormalizedJob[]> {
  try {
    const res = await fetch("https://www.arbeitnow.com/api/job-board-api", {
      cache: "no-store",
    });
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: Array<{
        slug: string;
        title: string;
        company_name: string;
        location?: string;
        remote?: boolean;
        description?: string;
        url: string;
        created_at?: number;
      }>;
    };
    if (!Array.isArray(data.data)) return [];

    return data.data.slice(0, 120).map((job) => {
      const location = job.location?.trim() || (job.remote ? "Remote" : "Global");
      return {
        externalId: `arbeitnow-${job.slug}`,
        title: job.title.trim(),
        company: job.company_name.trim(),
        location,
        workMode: detectWorkMode(location, job.remote),
        salaryText: "Not disclosed",
        description: stripHtml(job.description || job.title),
        applyUrl: job.url,
        postedAt: job.created_at ? new Date(job.created_at * 1000) : null,
      };
    });
  } catch {
    return [];
  }
}

export async function syncExternalJobs(): Promise<SyncResult> {
  const [remotive, arbeitnow] = await Promise.all([
    fetchRemotiveJobs(),
    fetchArbeitnowJobs(),
  ]);

  const allJobs = [...remotive, ...arbeitnow];
  const now = new Date();
  let upserted = 0;
  let skipped = 0;

  for (const job of allJobs) {
    if (!job.title || !job.company || !job.applyUrl) {
      skipped += 1;
      continue;
    }

    const exp = detectExperience(`${job.title} ${job.description}`);
    const requiredSkills = extractSkills(`${job.title} ${job.description}`);

    await prisma.jobRole.upsert({
      where: { externalId: job.externalId },
      create: {
        externalId: job.externalId,
        title: job.title,
        company: job.company,
        location: job.location,
        workMode: job.workMode,
        salaryText: job.salaryText,
        description: job.description,
        applyUrl: job.applyUrl,
        requiredSkills,
        experienceLabel: exp.experienceLabel,
        isFresherFriendly: exp.isFresherFriendly,
        hiddenExpFlag: exp.hiddenExpFlag,
        source: "ATS_SYNC",
        isActive: true,
        postedAt: job.postedAt,
        lastSeenAt: now,
      },
      update: {
        title: job.title,
        company: job.company,
        location: job.location,
        workMode: job.workMode,
        salaryText: job.salaryText,
        description: job.description,
        applyUrl: job.applyUrl,
        requiredSkills,
        experienceLabel: exp.experienceLabel,
        isFresherFriendly: exp.isFresherFriendly,
        hiddenExpFlag: exp.hiddenExpFlag,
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
    sources: {
      remotive: remotive.length,
      arbeitnow: arbeitnow.length,
    },
  };
}