import { LedgeRunner } from "@/components/model-lab/LedgeRunner";
import type { Metadata } from "next";
import { JobDashboard } from "@/components/dashboard/job-dashboard";
import { SectionHeader } from "@/components/layout/section";
import { HeroVisual } from "@/components/three/hero-visual";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "Review your ClipRescue enhancement jobs, their status and their results.",
};

export default function DashboardPage() {
  return (
    <>
      <LedgeRunner />
      <header className="dashboard-intro relative isolate overflow-hidden">
        <div aria-hidden className="grid-backdrop pointer-events-none absolute inset-0" />
        <div aria-hidden className="dashboard-intro-light absolute inset-0 -z-10" />
        <div className="container-page relative grid min-h-[17rem] items-center gap-2 py-9 sm:grid-cols-[1fr_17rem] sm:py-6 lg:grid-cols-[1fr_25rem]">
          <SectionHeader
            as="h1"
            eyebrow="ClipRescue"
            title="Dashboard"
            description="Track your gameplay and enhancement jobs, compare results, and download finished videos."
          />
          <HeroVisual compact className="mx-auto max-w-[20rem] sm:justify-self-end" />
        </div>
      </header>
      <JobDashboard />
    </>
  );
}
