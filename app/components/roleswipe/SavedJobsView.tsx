"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/app/components/Icon";
import type { SavedJobDTO, SavedJobStatus } from "@/lib/roleswipe/types";
import {
  FRESHER_VERDICT_META,
  SAVED_STATUS_META,
  SAVED_STATUS_ORDER,
  WORK_MODE_LABELS,
  formatBatchLabel,
  getScoreTone,
} from "./ui-helpers";

type StatusFilter = "ALL" | SavedJobStatus;

type SavedJobPatch = {
  status?: SavedJobStatus;
  notes?: string;
  outreachDraft?: string;
};

type SavedJobsViewProps = {
  savedJobs: SavedJobDTO[];
  loading: boolean;
  onUpdateSavedJob: (jobId: string, patch: SavedJobPatch) => Promise<boolean>;
  onRemoveSavedJob: (jobId: string) => Promise<boolean>;
  onGoToDiscover: () => void;
  onStartApply?: (job: { id: string; title: string; company: string }) => void;
};

function safeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return null;
}
const PIPELINE_STEPS: SavedJobStatus[] = [
  "SAVED",
  "APPLIED",
  "INTERVIEW",
  "OFFER",
];

function StatusPipelineBar({ status }: { status: SavedJobStatus }) {
  const isRejected = status === "REJECTED";
  const activeIndex = isRejected ? -1 : PIPELINE_STEPS.indexOf(status);

  return (
    <div className="mt-3 flex items-center gap-1.5">
      {PIPELINE_STEPS.map((step, index) => {
        const done = !isRejected && activeIndex >= index;
        const current = !isRejected && activeIndex === index;
        return (
          <div key={step} className="flex min-w-0 flex-1 flex-col gap-1">
            <div
              className={`h-1.5 w-full rounded-full transition-colors ${
                isRejected
                  ? "bg-[#f2dde0]"
                  : done
                    ? current
                      ? "bg-[#df6573]"
                      : "bg-[#4f9d79]"
                    : "bg-[#f0e9e3]"
              }`}
            />
            <span
              className={`truncate text-[10px] font-semibold tracking-wide ${
                current
                  ? "text-[#c84e5d]"
                  : done
                    ? "text-[#267050]"
                    : "text-[#9c948d]"
              }`}
            >
              {SAVED_STATUS_META[step].label}
            </span>
          </div>
        );
      })}
      {isRejected ? (
        <span className="shrink-0 rounded-full border border-[#f0cfd3] bg-[#fdf3f4] px-2 py-0.5 text-[10px] font-bold text-[#b43c4a]">
          Rejected
        </span>
      ) : null}
    </div>
  );
}

type AutoApplyStatusInfo = {
  status: string;
  reason: string | null;
};

type SavedJobCardProps = {
  saved: SavedJobDTO;
  onUpdateSavedJob: (jobId: string, patch: SavedJobPatch) => Promise<boolean>;
  onRemoveSavedJob: (jobId: string) => Promise<boolean>;
  onStartApply?: (job: { id: string; title: string; company: string }) => void;
  autoApplyStatus?: AutoApplyStatusInfo;
  onAutoApplyQueued?: (jobId: string, status: string) => void;
};

function SavedJobCard({ saved, onUpdateSavedJob, onRemoveSavedJob, onStartApply, autoApplyStatus, onAutoApplyQueued, }: SavedJobCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [removeBusy, setRemoveBusy] = useState(false);
  const [notes, setNotes] = useState(saved.notes);
  const [outreachDraft, setOutreachDraft] = useState(saved.outreachDraft);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [checkingApply, setCheckingApply] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueMessage, setQueueMessage] = useState<string | null>(null);

  const scoreTone = getScoreTone(saved.job.insight.matchScore);
  const statusMeta = SAVED_STATUS_META[saved.status];
  const verdictMeta = FRESHER_VERDICT_META[saved.job.insight.fresherVerdict];
  const applyHref = safeExternalUrl(saved.job.applyUrl);
  const isDirty = notes !== saved.notes || outreachDraft !== saved.outreachDraft;

  async function handleRemove() {
    setRemoveBusy(true);
    setFeedback(null);
    setRemoveError(null);
    const ok = await onRemoveSavedJob(saved.jobId);
    setRemoveBusy(false);
    if (!ok) {
      setRemoveError("Could not unsave job. Try again.");
    }
  }

  async function handleStatusChange(nextStatus: SavedJobStatus) {
    if (nextStatus === saved.status) return;
    setStatusBusy(true);
    setFeedback(null);
    const ok = await onUpdateSavedJob(saved.jobId, { status: nextStatus });
    setStatusBusy(false);
    if (ok) {
      setFeedback(`Moved to ${SAVED_STATUS_META[nextStatus].label}`);
    }
  }

  async function handleSaveDetails() {
    setSaveBusy(true);
    setFeedback(null);
    const ok = await onUpdateSavedJob(saved.jobId, { notes, outreachDraft });
    setSaveBusy(false);
    if (ok) {
      setFeedback("Notes & pitch saved");
    }
  }

  async function handleCopyPitch() {
    try {
      await navigator.clipboard.writeText(outreachDraft);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }
  async function handleSafeApply(href: string) {
    setApplyError(null);
    setCheckingApply(true);
    try {
      const res = await fetch("/api/roleswipe/auto-apply/check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: saved.jobId }),
      });
      const data = (await res.json()) as {
        eligible?: boolean;
        message?: string;
        job?: { applyUrl?: string };
      };

      if (!res.ok || !data.eligible) {
        setApplyError(
          data.message ?? "This job is no longer accepting applications.",
        );
        return;
      }

      onStartApply?.({
        id: saved.jobId,
        title: saved.job.title,
        company: saved.job.company,
      });
      window.open(data.job?.applyUrl ?? href, "_blank", "noopener,noreferrer");
    } catch {
      setApplyError("Could not verify job status. Please try again.");
    } finally {
      setCheckingApply(false);
    }
  }
  async function handleQueueAutoApply() {
    setQueueBusy(true);
    setQueueMessage(null);
    setApplyError(null);
    try {
      const res = await fetch("/api/roleswipe/auto-apply/queue", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: saved.jobId }),
      });
      const data = (await res.json()) as {
        queued?: boolean;
        message?: string;
      };

      if (!res.ok || !data.queued) {
        setApplyError(
          data.message ?? "Could not queue this job for auto-apply.",
        );
        return;
      }

      setQueueMessage("Added to Auto-Apply");
      onAutoApplyQueued?.(saved.jobId, "QUEUED");
    } catch {
      setApplyError("Could not reach auto-apply queue. Please try again.");
    } finally {
      setQueueBusy(false);
    }
  }

  return (
    <article className="rounded-2xl border border-[#eee5df] bg-white p-5 shadow-[0_10px_28px_rgb(91_72_61_/_4%)]">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${scoreTone.pillClass}`}
            >
              {saved.job.insight.matchScore}% match
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${verdictMeta.badgeClass}`}
            >
              {verdictMeta.label}
            </span>
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
            {autoApplyStatus ? (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                  autoApplyStatus.status === "QUEUED"
                    ? "border-[#bfe2cf] bg-[#eefaf3] text-[#267050]"
                    : autoApplyStatus.status === "EXPIRED"
                      ? "border-[#f0dcd7] bg-[#fff5f3] text-[#9b4a43]"
                      : "border-[#e7ddd6] bg-[#fbf9f6] text-[#6a625c]"
                }`}
              >
                {autoApplyStatus.status === "QUEUED"
                  ? "Auto-Apply: Queued"
                  : `Auto-Apply: ${autoApplyStatus.status}`}
              </span>
            ) : null}
            {autoApplyStatus?.reason ? (
            <p className="mt-1.5 rounded-lg border border-[#eee5df] bg-[#fbf9f6] px-2.5 py-1.5 text-xs text-[#5e554f]">
              {autoApplyStatus.reason}
            </p>
          ) : null}
          </div>

          <h2 className="mt-2.5 font-serif text-xl text-[#292725] sm:text-2xl">
            {saved.job.title}
          </h2>
          <p className="mt-0.5 text-sm font-medium text-[#5e554f]">
            {saved.job.company} · {saved.job.location} ·{" "}
            {WORK_MODE_LABELS[saved.job.workMode]}
          </p>
          <p className="mt-1 text-xs text-[#8a827b]">
            {saved.job.salaryText} · {formatBatchLabel(saved.job.eligibleBatches)}
            {saved.appliedAt
              ? ` · Applied ${new Date(saved.appliedAt).toLocaleDateString("en-IN", {
                  day: "numeric",
                  month: "short",
                })}`
              : ""}
          </p>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
       <label className="sr-only" htmlFor={`status-${saved.jobId}`}>
         Application status for {saved.job.title}
       </label>
       <select
         id={`status-${saved.jobId}`}
         value={saved.status}
         disabled={statusBusy || removeBusy}
         onChange={(event) =>
           handleStatusChange(event.target.value as SavedJobStatus)
         }
         className="cursor-pointer rounded-xl border border-[#e7ddd6] bg-[#fbf9f6] px-3 py-2 text-xs font-semibold text-[#3f3935] focus:border-[#df6573] focus:bg-white focus:outline-none disabled:opacity-60"
       >
         {SAVED_STATUS_ORDER.map((statusOption) => (
           <option key={statusOption} value={statusOption}>
             {SAVED_STATUS_META[statusOption].label}
           </option>
         ))}
       </select>

       <div className="flex flex-wrap items-center gap-2">
         <button
           type="button"
           onClick={() => setExpanded((prev) => !prev)}
           className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e7ddd6] bg-white px-3 py-2 text-xs font-semibold text-[#c84e5d] transition hover:border-[#df6573] hover:bg-[#fff6f4]"
         >
           <Icon name="message" className="h-3.5 w-3.5" />
           <span>{expanded ? "Hide workspace" : "Pitch & notes"}</span>
         </button>
         <button
           type="button"
           disabled={removeBusy || statusBusy || saveBusy}
           onClick={handleRemove}
           className="cursor-pointer rounded-xl border border-[#f0cfd3] bg-[#fdf3f4] px-3 py-2 text-xs font-semibold text-[#b43c4a] transition hover:bg-[#fae4e7] disabled:cursor-not-allowed disabled:opacity-45"
         >
           {removeBusy ? "Removing…" : "Unsave"}
         </button>
       </div>
     </div>
      </div>

       <StatusPipelineBar status={saved.status} />
      {saved.job.insight.missingSkills.length > 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-[#f3ece6] pt-3">
          <span className="text-[11px] font-semibold text-[#8a827b]">
            Missing:
          </span>
          {saved.job.insight.missingSkills.slice(0, 5).map((skill) => (
            <span
              key={skill}
              className="rounded-full border border-[#f0dcd7] bg-[#fff5f3] px-2 py-0.5 text-[11px] font-medium text-[#9b4a43]"
            >
              {skill}
            </span>
          ))}
        </div>
      ) : null}

      {expanded ? (
        <div className="mt-4 space-y-4 border-t border-[#f1ebe5] pt-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor={`pitch-${saved.jobId}`}
                  className="text-xs font-semibold text-[#4e4640]"
                >
                  Outreach pitch
                </label>
                <button
                  type="button"
                  onClick={handleCopyPitch}
                  className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-semibold text-[#c84e5d] hover:underline"
                >
                  <Icon
                    name={copied ? "check" : "sparkles"}
                    className="h-3 w-3"
                  />
                  <span>{copied ? "Copied" : "Copy"}</span>
                </button>
              </div>
              <textarea
                id={`pitch-${saved.jobId}`}
                rows={4}
                value={outreachDraft}
                onChange={(event) => setOutreachDraft(event.target.value)}
                className="w-full rounded-xl border border-[#e7ddd6] bg-[#fbf9f6] p-3 text-xs leading-relaxed text-[#3f3935] focus:border-[#df6573] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor={`notes-${saved.jobId}`}
                  className="text-xs font-semibold text-[#4e4640]"
                >
                  Personal notes
                </label>
                <button
                  type="button"
                  onClick={() => {
                    const nextDate = new Date();
                    nextDate.setDate(nextDate.getDate() + 3);
                    const formatted = nextDate.toLocaleDateString("en-IN", {
                      day: "numeric",
                      month: "short",
                    });
                    setNotes((prev) =>
                      prev.trim()
                        ? `${prev.trim()}\nFollow-up: ${formatted}`
                        : `Follow-up: ${formatted}`,
                    );
                  }}
                  className="cursor-pointer text-[11px] font-semibold text-[#2f6497] hover:underline"
                >
                  + Follow-up (+3d)
                </button>
              </div>
              <textarea
                id={`notes-${saved.jobId}`}
                rows={4}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Referral name, follow-up date, interview topics..."
                className="w-full rounded-xl border border-[#e7ddd6] bg-[#fbf9f6] p-3 text-xs leading-relaxed text-[#3f3935] placeholder:text-[#9c948d] focus:border-[#df6573] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
         <div className="flex flex-wrap items-center gap-3">
           <button
             type="button"
             disabled={saveBusy || removeBusy || !isDirty}
             onClick={handleSaveDetails}
             className="cursor-pointer rounded-xl bg-[#292725] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#3f3a36] disabled:cursor-not-allowed disabled:opacity-45"
           >
             {saveBusy ? "Saving…" : "Save changes"}
           </button>
           {feedback ? (
             <span className="text-xs font-medium text-[#267050]">
               {feedback}
             </span>
           ) : null}
         </div>

         {applyHref ? (
           <div className="flex w-full flex-col gap-1.5 sm:w-auto sm:items-end">
             <div className="flex flex-col gap-2 sm:flex-row">
               <button
                 type="button"
                 disabled={queueBusy || checkingApply}
                 onClick={() => void handleQueueAutoApply()}
                 className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#2f6497] bg-white px-4 py-2.5 text-sm font-semibold text-[#2f6497] transition hover:bg-[#f2f6fa] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
               >
                 <span>{queueBusy ? "Applying..." : "Auto-Apply"}</span>
               </button>
               <button
                 type="button"
                 disabled={checkingApply || queueBusy}
                 onClick={() => void handleSafeApply(applyHref)}
                 className="inline-flex min-h-[42px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#2f6497] px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-[#244e77] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
               >
                 <span>
                   {checkingApply ? "Checking..." : "Apply on Company Site"}
                 </span>
                 <Icon name="arrow" className="h-4 w-4" />
               </button>
             </div>
             {queueMessage ? (
               <p className="text-xs font-medium text-[#267050]">
                 {queueMessage}
               </p>
             ) : null}
             {applyError ? (
               <p className="text-xs font-medium text-[#b43c4a]">
                 {applyError}
               </p>
             ) : null}
           </div>
         ) : null}
       </div>
     </div>
   ) : feedback ? (
     <p className="mt-2 text-xs font-medium text-[#267050]">{feedback}</p>
   ) : null}

   {removeError ? (
     <p className="mt-2 text-xs font-medium text-[#b43c4a]">{removeError}</p>
   ) : null}
 </article>
  );
}

export function SavedJobsView({
  savedJobs,
  loading,
  onUpdateSavedJob,
  onGoToDiscover,
  onRemoveSavedJob,
  onStartApply,
}: SavedJobsViewProps) {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [autoApplyMap, setAutoApplyMap] = useState<
    Record<string, { status: string; reason: string | null }>
  >({});
  const [runBusy, setRunBusy] = useState(false);
  const [runFeedback, setRunFeedback] = useState<string | null>(null);

  async function refreshAutoApplyStatuses() {
    const res = await fetch("/api/roleswipe/auto-apply/queue", {
      cache: "no-store",
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      attempts?: Array<{
        jobId?: string;
        status?: string;
        reason?: string | null;
      }>;
    };
    if (!Array.isArray(data.attempts)) return;

    const next: Record<string, { status: string; reason: string | null }> = {};
    for (const a of data.attempts) {
      if (a.jobId && a.status) {
        next[a.jobId] = { status: a.status, reason: a.reason ?? null };
      }
    }
    setAutoApplyMap(next);
  }

  useEffect(() => {
    void refreshAutoApplyStatuses();
  }, []);

  async function handleRunAutoApply() {
    setRunBusy(true);
    setRunFeedback(null);
    try {
      const res = await fetch("/api/roleswipe/auto-apply/run", {
        method: "POST",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        processed?: number;
        succeeded?: number;
        failed?: number;
      };
      if (!res.ok || !data.ok) {
        setRunFeedback("Could not run Auto-Apply.");
        return;
      }
      await refreshAutoApplyStatuses();
      setRunFeedback(
        `Processed ${data.processed ?? 0}: ${data.succeeded ?? 0} submitted, ${data.failed ?? 0} failed.`,
      );
    } catch {
      setRunFeedback("Error running Auto-Apply.");
    } finally {
      setRunBusy(false);
    }
  }

  const countsByStatus: Record<SavedJobStatus, number> = {
    SAVED: 0,
    APPLIED: 0,
    INTERVIEW: 0,
    OFFER: 0,
    REJECTED: 0,
  };
  for (const item of savedJobs) {
    countsByStatus[item.status] += 1;
  }

  const visibleJobs =
    statusFilter === "ALL"
      ? savedJobs
      : savedJobs.filter((item) => item.status === statusFilter);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold tracking-[0.16em] text-[#b47b76] uppercase">
            Application Tracker
          </p>
          <h1 className="mt-1 font-serif text-3xl tracking-tight text-[#292725] sm:text-4xl">
            Saved jobs &amp; outreach
          </h1>
          <p className="mt-1 text-sm text-[#7f7872]">
            Track status from saved to offer, tailor referral messages, and keep notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          <span className="rounded-xl border border-[#eee5df] bg-white px-3.5 py-2 text-xs font-semibold text-[#645b54]">
            {savedJobs.length} total saved
          </span>
          <button
            type="button"
            disabled={runBusy}
            onClick={() => void handleRunAutoApply()}
            className="cursor-pointer rounded-xl bg-[#2f6497] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#244e77] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {runBusy ? "Running…" : "Run Auto-Apply"}
          </button>
          {runFeedback ? (
            <span className="text-xs font-medium text-[#267050]">
              {runFeedback}
            </span>
          ) : null}
        </div>
      </div>

      {/* Status filter pills */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => setStatusFilter("ALL")}
          className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
            statusFilter === "ALL"
              ? "border-[#df6573] bg-[#fff0ed] text-[#c84e5d]"
              : "border-[#e9e0d9] bg-white text-[#6a625c] hover:border-[#dccbc4]"
          }`}
        >
          All ({savedJobs.length})
        </button>

        {SAVED_STATUS_ORDER.map((status) => {
          const active = statusFilter === status;
          return (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`cursor-pointer rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                active
                  ? "border-[#df6573] bg-[#fff0ed] text-[#c84e5d]"
                  : "border-[#e9e0d9] bg-white text-[#6a625c] hover:border-[#dccbc4]"
              }`}
            >
              {SAVED_STATUS_META[status].label} ({countsByStatus[status]})
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="space-y-3">
          <div className="h-32 animate-pulse rounded-2xl border border-[#eee5df] bg-white" />
          <div className="h-32 animate-pulse rounded-2xl border border-[#eee5df] bg-white" />
        </div>
      ) : savedJobs.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-[#dfd4cc] bg-white p-10 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#fff0ed] text-[#c84e5d]">
            <Icon name="discover" className="h-6 w-6" />
          </div>
          <h2 className="mt-4 font-serif text-2xl text-[#292725]">
            No saved roles yet
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#7f7872]">
            Swipe right on any job card in Discover to save it here with an instant
            outreach draft.
          </p>
          <button
            type="button"
            onClick={onGoToDiscover}
            className="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#df6573] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#c84e5d]"
          >
            <span>Go to Discover</span>
            <Icon name="arrow" className="h-4 w-4" />
          </button>
        </div>
      ) : visibleJobs.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[#dfd4cc] bg-white p-8 text-center">
          <p className="text-sm font-medium text-[#5c544e]">
            No roles in &ldquo;{SAVED_STATUS_META[statusFilter as SavedJobStatus].label}&rdquo; yet.
          </p>
          <button
            type="button"
            onClick={() => setStatusFilter("ALL")}
            className="mt-3 cursor-pointer text-xs font-semibold text-[#c84e5d] hover:underline"
          >
            Show all saved roles
          </button>
        </div>
      ) : (
        <div className="space-y-3.5">
          {visibleJobs.map((saved) => (
            <SavedJobCard
              key={saved.id}
              saved={saved}
              onUpdateSavedJob={onUpdateSavedJob}
              onRemoveSavedJob={onRemoveSavedJob}
              onStartApply={onStartApply}
              autoApplyStatus={autoApplyMap[saved.jobId]}
              onAutoApplyQueued={(jobId, status) =>
                setAutoApplyMap((prev) => ({
                  ...prev,
                  [jobId]: { status, reason: prev[jobId]?.reason ?? null },
                }))
              }
            />
          ))}
        </div>
      )}
    </div>
  );
}