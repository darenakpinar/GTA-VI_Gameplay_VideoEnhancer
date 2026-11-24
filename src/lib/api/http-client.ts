import type {
  APIError,
  CreateJobRequest,
  EnhancementJob,
  EnhancementResult,
  ProcessingModeOption,
  UploadedVideo,
  VideoMetadata,
} from "@/types/enhancement";
import { isActive } from "@/types/enhancement";
import { ForgeApiError, type EnhancementApi, type JobListener, type UploadOptions } from "./client";
import { toJob, toModeOption, toUploadedVideo, type WireEngine, type WireJob, type WireUpload } from "./wire";

const POLL_INTERVAL_MS = 1000;
const UNREACHABLE: APIError = {
  code: "NETWORK",
  message: "Could not reach the FORGE API. Check that the backend is running.",
  retryable: true,
};

/**
 * Client for the FORGE API (`backend/`, FastAPI). Routes are under `/api/v1`.
 *
 * Authentication is a guest-session cookie the API sets on the first upload,
 * so every request is sent with credentials. Nothing secret lives in this
 * bundle: the base URL is the only configuration.
 */
export class HttpEnhancementClient implements EnhancementApi {
  readonly mode = "live" as const;
  private readonly base: string;

  constructor(baseUrl: string) {
    this.base = `${baseUrl.replace(/\/+$/, "")}/api/v1`;
  }

  // The browser's own reading of the file is not sent: the server probes the
  // real stream with FFprobe and returns what it measured.
  uploadVideo(file: File, _metadata: VideoMetadata, options: UploadOptions = {}): Promise<UploadedVideo> {
    // XMLHttpRequest rather than fetch: fetch cannot report upload progress.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const body = new FormData();
      body.append("file", file, file.name);

      xhr.open("POST", `${this.base}/uploads${options.mode === "gameplay" ? "?mode=gameplay" : ""}`);
      xhr.responseType = "json";
      xhr.withCredentials = true;
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) options.onProgress?.(event.loaded / event.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300 && xhr.response) {
          resolve(toUploadedVideo(xhr.response as WireUpload));
        } else {
          reject(new ForgeApiError(asApiError(xhr.response, xhr.status)));
        }
      };
      xhr.onerror = () => reject(new ForgeApiError(UNREACHABLE));
      xhr.onabort = () => reject(new DOMException("Upload canceled", "AbortError"));
      if (options.signal?.aborted) {
        reject(new DOMException("Upload canceled", "AbortError"));
        return;
      }
      options.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
      xhr.send(body);
    });
  }

  async createJob(request: CreateJobRequest): Promise<EnhancementJob> {
    const job = await this.request<WireJob>("/jobs", {
      method: "POST",
      headers: request.idempotencyKey ? { "Idempotency-Key": request.idempotencyKey } : undefined,
      body: JSON.stringify({
        uploadId: request.videoId,
        preset: request.settings.preset,
        upscaleFactor: request.settings.scale,
        targetHeight: request.settings.targetHeight,
        mode: request.settings.mode ?? "standard",
      }),
    });
    return toJob(job);
  }

  async getJob(jobId: string): Promise<EnhancementJob> {
    return toJob(await this.request<WireJob>(`/jobs/${encodeURIComponent(jobId)}`));
  }

  watchJob(jobId: string, listener: JobListener): () => void {
    // Polling keeps the contract simple; swap for SSE/WebSocket without touching callers.
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (stopped) return;
      try {
        const job = await this.getJob(jobId);
        if (stopped) return;
        listener(job);
        if (!isActive(job)) return;
      } catch (cause) {
        // The job is gone (deleted, or the session changed): stop asking.
        if (cause instanceof ForgeApiError && cause.error.status === 404) return;
        // Anything else is treated as transient and retried on the next tick.
      }
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    };
    void tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  async cancelJob(jobId: string): Promise<EnhancementJob> {
    return toJob(await this.request<WireJob>(`/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" }));
  }

  async getResult(jobId: string): Promise<EnhancementResult | null> {
    return (await this.getJob(jobId)).result;
  }

  async listJobs(after?: string): Promise<EnhancementJob[]> {
    return (await this.request<WireJob[]>(after ? `/jobs?after=${encodeURIComponent(after)}` : "/jobs")).map(toJob);
  }

  async deleteJob(jobId: string): Promise<void> {
    await this.request(`/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" });
  }

  async listModes(): Promise<ProcessingModeOption[]> {
    return (await this.request<WireEngine[]>("/engines")).map(toModeOption);
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.base}${path}`, {
        ...init,
        credentials: "include",
        cache: "no-store",
        headers: {
          Accept: "application/json",
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
      });
    } catch {
      throw new ForgeApiError(UNREACHABLE);
    }
    const payload: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new ForgeApiError(asApiError(payload, response.status));
    return payload as T;
  }
}

function asApiError(payload: unknown, status: number): APIError {
  const body = (payload ?? {}) as Partial<APIError>;
  if (status === 0) return UNREACHABLE;
  return {
    code: typeof body.code === "string" ? body.code : `HTTP_${status}`,
    message: typeof body.message === "string" ? body.message : `Request failed (${status}).`,
    status,
    retryable: body.retryable ?? status >= 500,
    details: body.details,
  };
}
