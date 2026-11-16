"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getEnhancementApi } from "@/lib/api";
import { INITIAL_JOBS_STATE, JobStore, type JobsState } from "./job-store";

let store: JobStore | null = null;

/** App-wide job store, created on first use in the browser. */
export function getJobStore(): JobStore {
  store ??= new JobStore(getEnhancementApi());
  return store;
}

const getServerSnapshot = (): JobsState => INITIAL_JOBS_STATE;

/** Subscribe to the job list. Triggers the initial load once per session. */
export function useJobs(): JobsState & { store: JobStore } {
  const jobStore = getJobStore();
  const state = useSyncExternalStore(jobStore.subscribe, jobStore.getState, getServerSnapshot);

  useEffect(() => {
    if (jobStore.getState().status === "idle") void jobStore.load();
  }, [jobStore]);

  return { ...state, store: jobStore };
}
