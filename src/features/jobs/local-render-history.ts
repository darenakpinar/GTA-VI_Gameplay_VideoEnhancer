const PREFIX = "forge-local-render:";
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
export const LOCAL_RENDER_HISTORY_EVENT = "forge-local-render-history";
export const LOCAL_RENDER_SCOPE = "forge-browser-renders";

export interface LocalRenderRecord {
  id: string;
  fileName: string;
  startedAt: number;
  updatedAt: number;
  stage: string;
  lastStage?: string;
  completed?: number;
  total?: number;
  error?: string;
  interrupted?: boolean;
}

export function saveLocalRenderRecord(record: LocalRenderRecord) {
  try {
    localStorage.setItem(PREFIX + record.id, JSON.stringify(record));
    window.dispatchEvent(new Event(LOCAL_RENDER_HISTORY_EVENT));
  } catch {
    // History is best effort. Storage restrictions must not stop a render.
  }
}

export function listLocalRenderRecords(): LocalRenderRecord[] {
  const cutoff = Date.now() - MAX_AGE;
  const records: LocalRenderRecord[] = [];
  try {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(PREFIX));
    for (const key of keys) {
      const value = localStorage.getItem(key);
      if (!value) continue;
      let record: LocalRenderRecord;
      try {
        record = JSON.parse(value);
      } catch {
        continue;
      }
      if (record?.id !== key.slice(PREFIX.length) || !Number.isFinite(record.updatedAt) ||
        !Number.isFinite(record.startedAt) || typeof record.fileName !== "string" || typeof record.stage !== "string") continue;
      if (record.updatedAt < cutoff) localStorage.removeItem(key);
      else records.push(record);
    }
  } catch {
    // Return records already read if storage is unavailable.
  }
  return records.sort((a, b) => b.startedAt - a.startedAt);
}

export function removeLocalRenderRecord(id: string) {
  localStorage.removeItem(PREFIX + id);
  window.dispatchEvent(new Event(LOCAL_RENDER_HISTORY_EVENT));
}

export function isLocalRenderFinished(stage: string) {
  return stage === "Complete" || stage === "Failed" || stage === "Canceled";
}
