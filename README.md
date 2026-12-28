# RoleSwipe

RoleSwipe is a responsive, swipe-based job discovery and auto-apply platform tailored for entry-level and fresher tech roles. Browse curated live listings across India and global remote feeds, match against your resume, and run automated ATS form-filling via a Playwright worker.

## Features

- **Swipe-First Job Feed:** Mobile-first Discover UI with pointer/touch gestures, Like/Pass buttons, and keyboard navigation.
- **Live Multi-ATS Sync Pipeline:** Fetches and normalizes real openings from 5 sources: **Greenhouse**, **Lever**, **Ashby**, **Remotive**, and **JSearch** (`lib/roleswipe/job-boards.ts`).
- **80/20 India-to-Global Curation:** Custom regex filtering for fresher/entry-level relevance, experience classification, and a feed cap maintaining roughly **80% India / 20% Global Remote** roles (95+ curated active roles from 234 raw listings).
- **Resume-Driven Matching & Extraction:** Parses candidate profiles and resume text for contact info, links, and college status.
- **Playwright Auto-Apply Worker:** Headless browser worker (`scripts/playwright-worker.ts`) that downloads the candidate's PDF resume, fills standard and React-controlled ATS form fields (Greenhouse, Lever), answers custom questions heuristically, and attaches the resume.
- **Honest Verification & Integrity:** Verifies real submission confirmation on ATS portals and safely marks CAPTCHA-, OTP-, or external-portal-gated attempts as `FAILED` with explicit reasons instead of recording false successes.
- **Production-Grade Persistence & Protection:** PostgreSQL via Prisma ORM 7 (Neon), Upstash Redis distributed rate limiting, and Vitest test coverage.

## Technology

- **Frontend / Framework:** Next.js App Router, React 19, TypeScript, Tailwind CSS 4
- **Database & ORM:** PostgreSQL (Neon serverless) with Prisma ORM 7 (`JobRole`, `CandidateProfile`, `AutoApplyAttempt`, etc.)
- **Caching & Rate Limiting:** Upstash Redis
- **Automation:** Playwright (headless Chromium worker via `tsx`)
- **Testing:** Vitest (unit tests) + opt-in PostgreSQL integration tests

## Requirements

- Node.js 20.9 or newer (Node.js 22 recommended)
- npm

## Install and Run

```bash
npm install
npm run dev
