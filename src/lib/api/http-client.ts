import type {
  APIError,
  CreateJobRequest,
  EnhancementJob,
  EnhancementResult,
  UploadedVideo,
  VideoMetadata,
} from "@/types/enhancement";
import { isActive } from "@/types/enhancement";
import { ForgeApiError, type EnhancementApi, type JobListener, type UploadOptions } from "./client";

const POLL_INTERVAL_MS = 1500;

/**
 * Client for the FORGE API gateway (see ARCHITECTURE.md for the route table).
 * Not exercised in Phase 1: it is selected only when NEXT_PUBLIC_FORGE_API_URL
 * is set, and the backend services do not exist yet.
 */
export class HttpEnhancementClient implements EnhancementApi {
  readonly mode = "live" as const;

  constructor(private readonly baseUrl: string) {}

  uploadVideo(file: File, metadata: VideoMetadata, options: UploadOptions = {}): Promise<UploadedVideo> {
    // XMLHttpRequest rather than fetch: fetch cannot report upload progress.
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const body = new FormData();
      body.append("file", file);
      body.append("metadata", JSON.stringify(metadata));

      xhr.open("POST", this.url("/v1/videos"));
      xhr.responseType = "json";
      xhr.withCredentials = true;
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) options.onProgress?.(event.loaded / event.total);
      };
      xhr.onload = () => {
        if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as UploadedVideo);
        else reject(new ForgeApiError(asApiError(xhr.response, xhr.status)));
      };
      xhr.onerror = () =>
        reject(new ForgeApiError({ code: "NETWORK", message: "Could not reach FORGE.", retryable: true }));
      xhr.onabort = () => reject(new DOMException("Upload canceled", "AbortError"));
      options.signal?.addEventListener("abort", () => xhr.abort(), { once: true });
      xhr.send(body);
    });
  }

  createJob(request: CreateJobRequest): Promise<EnhancementJob> {
    return this.request("/v1/jobs", { method: "POST", body: JSON.stringify(request) });
  }

  getJob(jobId: string): Promise<EnhancementJob> {
    return this.request(`/v1/jobs/${encodeURIComponent(jobId)}`);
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
      } catch {
        // Transient failures are retried on the next tick.
      }
      timer = setTimeout(tick, POLL_INTERVAL_MS);
    };
    void tick();

    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }

  cancelJob(jobId: string): Promise<EnhancementJob> {
    return this.request(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { method: "POST" });
  }

  async getResult(jobId: string): Promise<EnhancementResult | null> {
    try {
      return await this.request<EnhancementResult>(`/v1/jobs/${encodeURIComponent(jobId)}/result`);
    } catch (cause) {
      if (cause instanceof ForgeApiError && cause.error.status === 404) return null;
      throw cause;
    }
  }

  listJobs(): Promise<EnhancementJob[]> {
    return this.request("/v1/jobs");
  }

  async deleteJob(jobId: string): Promise<void> {
    await this.request(`/v1/jobs/${encodeURIComponent(jobId)}`, { method: "DELETE" });
  }

  private url(path: string): string {
    return `${this.baseUrl.replace(/\/+$/, "")}${path}`;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    let response: Response;
    try {
      response = await fetch(this.url(path), {
        ...init,
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", ...init.headers },
      });
    } catch {
      throw new ForgeApiError({ code: "NETWORK", message: "Could not reach FORGE.", retryable: true });
    }
    const payload: unknown = response.status === 204 ? null : await response.json().catch(() => null);
    if (!response.ok) throw new ForgeApiError(asApiError(payload, response.status));
    return payload as T;
  }
}

function asApiError(payload: unknown, status: number): APIError {
  const body = (payload ?? {}) as Partial<APIError>;
  return {
    code: typeof body.code === "string" ? body.code : `HTTP_${status}`,
    message: typeof body.message === "string" ? body.message : `Request failed (${status}).`,
    status,
    retryable: body.retryable ?? status >= 500,
    details: body.details,
  };
}
