import type { Metadata } from "next";
import { JobDashboard } from "@/components/dashboard/job-dashboard";
import { PageHero } from "@/components/layout/section";

export const metadata: Metadata = {
  title: "Dashboard",
  description: "Review your ClipRescue enhancement jobs, their status and their results.",
};

export default function DashboardPage() {
  return (
    <>
      <PageHero
        eyebrow="ClipRescue"
        title="Dashboard"
        description="Every enhancement job you start, with its settings, progress and result."
      />
      <JobDashboard />
    </>
  );
}
