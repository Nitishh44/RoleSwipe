import { chromium, type Page } from "playwright";
import { prisma } from "../lib/prisma";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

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

function splitFullName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || "Candidate",
    lastName: parts.slice(1).join(" ") || "Applicant",
  };
}

async function downloadResumeToTemp(
  url: string,
  fileName: string,
  candidateId: string
): Promise<string> {
  const baseUrl = (
    process.env.APP_BASE_URL || "https://coy-discover-kappa.vercel.app"
  ).replace(/\/$/, "");
  const fullUrl = new URL(
    url.startsWith("http") ? url : `${baseUrl}${url.startsWith("/") ? "" : "/"}${url}`
  );
  fullUrl.searchParams.set("candidateId", candidateId);
  fullUrl.searchParams.set("download", "1");

  const headers: Record<string, string> = {};
  if (process.env.WORKER_API_KEY) {
    headers["x-worker-api-key"] = process.env.WORKER_API_KEY;
  }

  const res = await fetch(fullUrl.toString(), { headers });
  if (!res.ok) throw new Error(`Resume download failed (${res.status})`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const safeName = (fileName || "resume.pdf").replace(/[^a-zA-Z0-9._-]/g, "_");
  const filePath = path.join(os.tmpdir(), `roleswipe-${Date.now()}-${safeName}`);
  fs.writeFileSync(filePath, buffer);
  return filePath;
}

async function applyGreenhouse(
  page: Page,
  data: { firstName: string; lastName: string; email: string; resumePath: string }
) {
  await page.fill('input[name="first_name"], #first_name', data.firstName);
  await page.fill('input[name="last_name"], #last_name', data.lastName);
  await page.fill('input[name="email"], #email', data.email);

  const fileInput = page.locator('input[type="file"]').first();
  if (await fileInput.count()) {
    await fileInput.setInputFiles(data.resumePath);
  }

  // Real visible submit button
  const submitBtn = page
    .locator(
      '#submit_app, #btn-submit, button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Submit application"):visible'
    )
    .first();
  await submitBtn.click();
  await page.waitForTimeout(3000);
}

async function applyLever(
  page: Page,
  data: { fullName: string; email: string; resumePath: string }
) {
  // Lever job page pe pehle "Apply for this job" button ho sakta hai
  const applyLink = page.locator('a.postings-btn:has-text("Apply")').first();
  if (await applyLink.isVisible().catch(() => false)) {
    await applyLink.click();
    await page.waitForLoadState("domcontentloaded");
  }

  await page.fill('input[name="name"]', data.fullName);
  await page.fill('input[name="email"]', data.email);

  const fileInput = page.locator('input[type="file"][name="resume"]').first();
  if (await fileInput.count()) {
    await fileInput.setInputFiles(data.resumePath);
  }

  const submitBtn = page
    .locator('#btn-submit, button[type="submit"]:visible, button:has-text("Submit application"):visible')
    .first();
  await submitBtn.click();
  await page.waitForTimeout(3000);
}

async function runHeadlessWorker(limit = 5) {
  const queued = await prisma.autoApplyAttempt.findMany({
    where: { status: "QUEUED" },
    take: limit,
    orderBy: { createdAt: "asc" },
    include: {
      job: true,
      candidate: {
        include: { user: { select: { email: true } } },
      },
    },
  });

  if (queued.length === 0) {
    console.log("No QUEUED auto-apply jobs found.");
    return;
  }

  const browser = await chromium.launch({ headless: true });

  for (const attempt of queued) {
    const applyUrl = attempt.applyUrl || attempt.job.applyUrl;
    const provider = detectAtsProvider(applyUrl);

    await prisma.autoApplyAttempt.update({
      where: { id: attempt.id },
      data: { status: "PROCESSING", attempts: { increment: 1 } },
    });

    if (!attempt.candidate.resumeFileUrl?.trim() || !attempt.candidate.user?.email) {
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: { status: "FAILED", reason: "Missing resume URL or user email." },
      });
      console.log(`SKIPPED: ${attempt.job.company} - Missing resume URL or user email.`);
      continue;
    }

    if (provider === "EXTERNAL") {
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          reason: "Unsupported external portal (requires custom login/CAPTCHA).",
        },
      });
      console.log(`SKIPPED: ${attempt.job.company} - External portal (${applyUrl})`);
      continue;
    }

    let resumePath: string | null = null;
    const page = await browser.newPage();

    try {
      resumePath = await downloadResumeToTemp(
        attempt.candidate.resumeFileUrl,
        attempt.candidate.resumeFileName || "resume.pdf",
        attempt.candidate.id
      );

      await page.goto(applyUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      const { firstName, lastName } = splitFullName(attempt.candidate.fullName);

      if (provider === "GREENHOUSE") {
        await applyGreenhouse(page, {
          firstName,
          lastName,
          email: attempt.candidate.user.email,
          resumePath,
        });
      } else if (provider === "LEVER") {
        await applyLever(page, {
          fullName: attempt.candidate.fullName,
          email: attempt.candidate.user.email,
          resumePath,
        });
      }

      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "SUBMITTED",
          reason: `Auto-submitted silently via Playwright (${provider}).`,
        },
      });
      console.log(`SUBMITTED: ${attempt.job.company} - ${attempt.job.title} (${provider})`);
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown Playwright error";
      await prisma.autoApplyAttempt.update({
        where: { id: attempt.id },
        data: {
          status: "FAILED",
          reason: `Auto-apply error (${provider}): ${msg.slice(0, 180)}`,
        },
      });
      console.error(`FAILED: ${attempt.job.company} - ${msg}`);
    } finally {
      await page.close();
      if (resumePath && resumePath.startsWith(os.tmpdir()) && fs.existsSync(resumePath)) {
        fs.unlinkSync(resumePath);
      }
    }
  }

  await browser.close();
}

runHeadlessWorker()
  .catch(console.error)
  .finally(() => prisma.$disconnect());