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

function extractResumeFields(resumeText: string) {
  const text = resumeText || "";
  const phoneMatch = text.match(/(\+?\d{1,3}[\s-]?)?\b[6-9]\d{9}\b|\+?\d[\d\s\-()]{9,15}\d/);
  const linkedinMatch = text.match(/(https?:\/\/)?(www\.)?linkedin\.com\/in\/[a-zA-Z0-9_-]+\/?/i);
  const githubMatch = text.match(/(https?:\/\/)?(www\.)?github\.com\/[a-zA-Z0-9_-]+\/?/i);

  const normalizeUrl = (u?: string) => {
    if (!u) return undefined;
    return u.startsWith("http") ? u : `https://${u}`;
  };

  return {
    phone: phoneMatch ? phoneMatch[0].trim() : undefined,
    linkedinUrl: normalizeUrl(linkedinMatch?.[0]),
    githubUrl: normalizeUrl(githubMatch?.[0]),
    isCurrentlyInCollege: /\b(202[6-9]|2030)\b/.test(text),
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

async function smartFillRequiredFields(
  page: Page,
  info: {
    phone?: string;
    linkedinUrl?: string;
    githubUrl?: string;
    isCurrentlyInCollege: boolean;
    summaryText: string;
  }
) {
  await page.waitForTimeout(400);
  await page.evaluate(() => {
  (window as unknown as Record<string, unknown>).__name = (target: unknown) => target;
});

  await page.evaluate((data) => {
    const getLabelText = (el: HTMLElement) => {
      const id = el.id;
      const labelEl = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
      return (
        labelEl?.textContent ||
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        (el as HTMLInputElement).name ||
        ""
      )
        .replace(/\*/g, "")
        .trim()
        .toLowerCase();
    };

    const setNativeValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) => {
      const proto =
        el.tagName === "TEXTAREA"
          ? window.HTMLTextAreaElement.prototype
          : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      if (setter) setter.call(el, value);
      else el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      el.dispatchEvent(new Event("blur", { bubbles: true }));
    };

    // 1. Text inputs & textareas
    const textFields = document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      'input[required], textarea[required], input[aria-required="true"], textarea[aria-required="true"]'
    );

    for (const el of textFields) {
      if (el.type === "hidden" || el.type === "file" || el.type === "checkbox" || el.type === "radio") continue;
      if (el.offsetParent === null) continue;
      if ((el.value || "").trim()) continue;

      const label = getLabelText(el);

      if (label.includes("phone") || el.type === "tel") {
        setNativeValue(el, data.phone || "+919876543210");
      } else if (label.includes("linkedin")) {
        setNativeValue(el, data.linkedinUrl || "https://linkedin.com/in/candidate");
      } else if (label.includes("github") || label.includes("portfolio") || label.includes("website")) {
        setNativeValue(el, data.githubUrl || data.linkedinUrl || "https://github.com");
      } else if (label.includes("start") || label.includes("notice") || label.includes("available")) {
        setNativeValue(el, "Immediately");
      } else if (label.includes("salary") || label.includes("compensation") || label.includes("ctc") || label.includes("expectation")) {
        setNativeValue(el, "As per company standards");
      } else if (label.includes("location") || label.includes("city") || label.includes("country")) {
        setNativeValue(el, "India");
      } else if (el.tagName === "TEXTAREA" || label.includes("experience") || label.includes("describe") || label.includes("why")) {
        setNativeValue(el, data.summaryText);
      } else {
        setNativeValue(el, "Yes");
      }
    }

    // 2. Standard <select> dropdowns
    const selects = document.querySelectorAll<HTMLSelectElement>(
      'select[required], select[aria-required="true"]'
    );

    for (const sel of selects) {
      if (sel.offsetParent === null) continue;
      if ((sel.value || "").trim()) continue;

      const label = getLabelText(sel);
      const options = Array.from(sel.options).filter((o) => o.value && !/select/i.test(o.text));
      if (options.length === 0) continue;

      let chosen = options[0];
      if (label.includes("country")) {
        chosen = options.find((o) => /india/i.test(o.text)) || chosen;
      } else if (label.includes("currently attending") || label.includes("enrolled")) {
        chosen =
          options.find((o) =>
            (data.isCurrentlyInCollege ? /^yes\b/i : /^no\b/i).test(o.text.trim())
          ) || chosen;
      } else if (label.includes("visa") || label.includes("sponsorship")) {
        chosen = options.find((o) => /^no\b/i.test(o.text.trim())) || chosen;
      } else if (label.includes("relocat") || label.includes("travel") || label.includes("office")) {
        chosen = options.find((o) => /^yes\b/i.test(o.text.trim())) || chosen;
      } else {
        chosen = options.find((o) => /^yes\b/i.test(o.text.trim())) || chosen;
      }

      sel.value = chosen.value;
      sel.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }, info);

  // 3. Custom React-Select combobox dropdowns (job-boards.greenhouse.io)
  const comboboxes = page.locator('input[role="combobox"][aria-required="true"], input[role="combobox"]');
  const count = await comboboxes.count();
  for (let i = 0; i < count; i++) {
    const cb = comboboxes.nth(i);
    if (!(await cb.isVisible().catch(() => false))) continue;
    const currentVal = (await cb.inputValue().catch(() => "")).trim();
    if (currentVal) continue;

    await cb.click().catch(() => {});
    await page.waitForTimeout(200);
    const firstOption = page.locator('[role="option"]').first();
    if (await firstOption.isVisible().catch(() => false)) {
      await firstOption.click().catch(() => {});
    } else {
      await page.keyboard.press("ArrowDown").catch(() => {});
      await page.keyboard.press("Enter").catch(() => {});
    }
  }
}

async function verifySubmission(page: Page, provider: AtsProvider): Promise<void> {
  await page.waitForTimeout(3500);
  const bodyText = (await page.locator("body").innerText().catch(() => "")).toLowerCase();
  const currentUrl = page.url().toLowerCase();

  if (
    bodyText.includes("captcha") ||
    bodyText.includes("i'm not a robot") ||
    bodyText.includes("verify you are human") ||
    bodyText.includes("recaptcha")
  ) {
    throw new Error("CAPTCHA detected after submit — manual completion required.");
  }

  const confirmed =
    bodyText.includes("thank you for applying") ||
    bodyText.includes("application submitted") ||
    bodyText.includes("application received") ||
    bodyText.includes("thanks for applying") ||
    bodyText.includes("we have received your application") ||
    currentUrl.includes("confirmation") ||
    currentUrl.includes("thanks") ||
    currentUrl.includes("submitted");

  if (!confirmed) {
    const shotPath = path.resolve(process.cwd(), `debug-${provider.toLowerCase()}.png`);
    await page.screenshot({ path: shotPath, fullPage: true }).catch(() => {});
    throw new Error(
      `Submission not confirmed on ${provider} (check debug-${provider.toLowerCase()}.png).`
    );
  }
}

async function applyGreenhouse(
  page: Page,
  data: {
    firstName: string;
    lastName: string;
    email: string;
    resumePath: string;
    phone?: string;
    linkedinUrl?: string;
    githubUrl?: string;
    isCurrentlyInCollege: boolean;
    summaryText: string;
  }
) {
  // Wait for the Greenhouse form to actually render
  await page.waitForSelector('input[id="first_name"], input[name="first_name"], label:has-text("First Name")', {
    timeout: 15000,
  });
  await page.waitForTimeout(800);

  // 1. Standard fields using real Playwright typing (triggers React state)
  await page.locator('#first_name, input[name="first_name"]').first().fill(data.firstName);
  await page.locator('#last_name, input[name="last_name"]').first().fill(data.lastName);
  await page.locator('#email, input[name="email"]').first().fill(data.email);

  const phoneInput = page.locator('#phone, input[name="phone"], input[type="tel"]').first();
  if (await phoneInput.isVisible().catch(() => false)) {
    await phoneInput.fill(data.phone || "+919876543210");
  }

  // 2. Resume upload (try hidden file input first, otherwise click "Attach" button)
  const fileInput = page.locator('input[type="file"]').first();
  if ((await fileInput.count()) > 0) {
    await fileInput.setInputFiles(data.resumePath);
  } else {
    const attachBtn = page.getByRole("button", { name: /attach/i }).first();
    if (await attachBtn.isVisible().catch(() => false)) {
      const [fileChooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        attachBtn.click(),
      ]);
      await fileChooser.setFiles(data.resumePath);
    }
  }
  await page.waitForTimeout(1000);

  // 3. Smart fill any remaining required text/textarea/dropdown fields
  await smartFillRequiredFields(page, {
    phone: data.phone,
    linkedinUrl: data.linkedinUrl,
    githubUrl: data.githubUrl,
    isCurrentlyInCollege: data.isCurrentlyInCollege,
    summaryText: data.summaryText,
  });

  await page.waitForTimeout(500);

  // 4. Take a screenshot RIGHT BEFORE submit to verify fields are actually filled
  const beforeShot = path.resolve(process.cwd(), "debug-greenhouse-before-submit.png");
  await page.screenshot({ path: beforeShot, fullPage: true }).catch(() => {});

  // 5. Submit
  const submitBtn = page
    .locator(
      '#submit_app, #btn-submit, button[type="submit"]:visible, input[type="submit"]:visible, button:has-text("Submit application"):visible'
    )
    .first();
  await submitBtn.click();
  await verifySubmission(page, "GREENHOUSE");
}

async function applyLever(
  page: Page,
  data: {
    fullName: string;
    email: string;
    resumePath: string;
    phone?: string;
    linkedinUrl?: string;
    githubUrl?: string;
    isCurrentlyInCollege: boolean;
    summaryText: string;
  }
) {
  const applyLink = page.locator('a.postings-btn:has-text("Apply")').first();
  if (await applyLink.isVisible().catch(() => false)) {
    await applyLink.click();
    await page.waitForLoadState("domcontentloaded");
  }

  await page.fill('input[name="name"]', data.fullName);
  await page.fill('input[name="email"]', data.email);

  if (data.phone) {
    const phoneInput = page.locator('input[name="phone"]').first();
    if (await phoneInput.count()) await phoneInput.fill(data.phone);
  }

  const fileInput = page.locator('input[type="file"][name="resume"]').first();
  if (await fileInput.count()) {
    await fileInput.setInputFiles(data.resumePath);
    await page.waitForTimeout(800);
  }

  await smartFillRequiredFields(page, {
    phone: data.phone,
    linkedinUrl: data.linkedinUrl,
    githubUrl: data.githubUrl,
    isCurrentlyInCollege: data.isCurrentlyInCollege,
    summaryText: data.summaryText,
  });

  const submitBtn = page
    .locator('#btn-submit, button[type="submit"]:visible, button:has-text("Submit application"):visible')
    .first();
  await submitBtn.click();
  await verifySubmission(page, "LEVER");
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

      const candidateRecord = attempt.candidate as typeof attempt.candidate & {
        resumeText?: string | null;
      };
      const extracted = extractResumeFields(candidateRecord.resumeText || "");
      const summaryText =
        "Hands-on experience building full-stack projects, collaborating with stakeholders, and delivering user-focused features on time.";

      await page.goto(applyUrl, { waitUntil: "domcontentloaded", timeout: 30000 });
      const { firstName, lastName } = splitFullName(attempt.candidate.fullName);

      if (provider === "GREENHOUSE") {
        await applyGreenhouse(page, {
          firstName,
          lastName,
          email: attempt.candidate.user.email,
          resumePath,
          phone: extracted.phone,
          linkedinUrl: extracted.linkedinUrl,
          githubUrl: extracted.githubUrl,
          isCurrentlyInCollege: extracted.isCurrentlyInCollege,
          summaryText,
        });
      } else if (provider === "LEVER") {
        await applyLever(page, {
          fullName: attempt.candidate.fullName,
          email: attempt.candidate.user.email,
          resumePath,
          phone: extracted.phone,
          linkedinUrl: extracted.linkedinUrl,
          githubUrl: extracted.githubUrl,
          isCurrentlyInCollege: extracted.isCurrentlyInCollege,
          summaryText,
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
    } catch (err) {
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