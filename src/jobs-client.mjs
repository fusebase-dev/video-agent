// Dependency-free client for Node.js 22+. No CLI installation is required.
export class GuideJobsClient {
  constructor({ origin, token }) {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      )
    )
      throw Error("Use HTTPS outside localhost.");
    if (
      url.username ||
      url.password ||
      url.pathname !== "/" ||
      url.search ||
      url.hash
    )
      throw Error("Use a server origin without a path or credentials.");
    this.origin = url.origin;
    this.token = token;
  }
  async request(path, { method = "GET", json, bytes, key, signal } = {}) {
    const response = await fetch(this.origin + path, {
      method,
      redirect: "error",
      signal: signal ?? AbortSignal.timeout(30000),
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...(json ? { "Content-Type": "application/json" } : {}),
        ...(bytes ? { "Content-Type": "video/webm" } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      body: json ? JSON.stringify(json) : bytes,
    });
    if (!response.ok) {
      const detail = await response.json().catch(() => ({}));
      const error = Error(
        detail.error || `Guide API returned HTTP ${response.status}`,
      );
      error.status = response.status;
      throw error;
    }
    return response;
  }
  async create(input, key, signal) {
    return (
      await this.request("/v1/jobs", {
        method: "POST",
        json: { ...input, type: "render" },
        key,
        signal,
      })
    ).json();
  }
  async upload(id, chapter, bytes, signal) {
    return (
      await this.request(
        `/v1/jobs/${encodeURIComponent(id)}/clips/${encodeURIComponent(chapter)}`,
        { method: "PUT", bytes, signal },
      )
    ).json();
  }
  async createRecording(recipeId, mode, key, signal, sessions, presentation) {
    return (
      await this.request("/v1/jobs", {
        method: "POST",
        json: {
          type: "record",
          ...(presentation ? { presentation } : {}),
          recipeId,
          mode,
          ...(sessions ? { sessions } : {}),
        },
        key,
        signal,
      })
    ).json();
  }
  async list(signal) {
    return (await this.request("/v1/jobs", { signal })).json();
  }
  async recipes(signal) {
    return (await this.request("/v1/jobs/recipes", { signal })).json();
  }
  async start(id, signal) {
    return (
      await this.request(`/v1/jobs/${encodeURIComponent(id)}/start`, {
        method: "POST",
        signal,
      })
    ).json();
  }
  async status(id, signal) {
    return (
      await this.request(`/v1/jobs/${encodeURIComponent(id)}`, { signal })
    ).json();
  }
  async cancel(id, signal) {
    return (
      await this.request(`/v1/jobs/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        signal,
      })
    ).json();
  }
  async events(id, signal) {
    return (
      await this.request(`/v1/jobs/${encodeURIComponent(id)}/events`, {
        signal,
      })
    ).json();
  }
  // Returns a Response so callers can stream large artifacts to storage.
  artifact(id, name = "guide.mp4", signal) {
    return this.request(
      `/v1/jobs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(name)}`,
      { signal },
    );
  }
  async wait(
    id,
    { signal = AbortSignal.timeout(20 * 60 * 1000), onStatus = () => {} } = {},
  ) {
    for (;;) {
      const job = await this.status(id, signal);
      await onStatus(job);
      if (["completed", "failed", "cancelled"].includes(job.status)) return job;
      await new Promise((resolve, reject) => {
        const abort = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener("abort", abort);
          resolve();
        }, 1000);
        signal.addEventListener("abort", abort, { once: true });
        if (signal.aborted) abort();
      });
    }
  }
}
