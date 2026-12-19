import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

// Only machine-readable stage identifiers enter logs, never inputs, URLs or errors.
const identifier = (value) => {
  if (typeof value !== "string" || !/^[a-zA-Z0-9_.-]{1,80}$/.test(value))
    throw new Error(
      "Timing stage must be a machine identifier (1–80 characters)",
    );
  return value;
};

export async function createRecordLog(output, onProgress) {
  const runId = randomUUID();
  const stem = path.join(output, `record-${runId}`);
  const logPath = `${stem}.jsonl`;
  const summaryPath = `${stem}.summary.json`;
  const handle = await fs.open(logPath, "wx", 0o600);
  const started = performance.now();
  const stages = [];
  const active = new Map();
  let sequence = 0;
  let writes = Promise.resolve();
  const emit = (event) => {
    const entry = {
      schemaVersion: 1,
      runId,
      timestamp: new Date().toISOString(),
      elapsedMs: Math.round(performance.now() - started),
      ...event,
    };
    writes = writes.then(() => handle.write(`${JSON.stringify(entry)}\n`));
    writes.catch(() => {}); // Observed by finish; avoid an early unhandled rejection.
    // A UI observer must not interrupt a recording or expose adapter payloads.
    try {
      onProgress?.(entry);
    } catch {}
  };
  emit({ event: "run-start" });
  const heartbeat = setInterval(() => {
    emit({ event: "heartbeat", activeStages: [...active.values()] });
  }, 10000);
  heartbeat.unref();
  const timing = {
    async span(stage, operation) {
      identifier(stage);
      const spanId = ++sequence;
      const start = performance.now();
      active.set(spanId, stage);
      emit({ event: "stage-start", stage, spanId });
      let status = "passed";
      try {
        return await operation();
      } catch (error) {
        status = "failed";
        throw error;
      } finally {
        active.delete(spanId);
        const item = {
          stage,
          spanId,
          status,
          durationMs: Math.round(performance.now() - start),
        };
        stages.push(item);
        emit({ event: "stage-end", ...item });
      }
    },
  };
  return {
    timing,
    async finish(status) {
      clearInterval(heartbeat);
      const summary = {
        schemaVersion: 1,
        runId,
        status,
        durationMs: Math.round(performance.now() - started),
        stages,
        slowestStages: [...stages]
          .sort((a, b) => b.durationMs - a.durationMs)
          .slice(0, 10),
        note: "Stages can overlap or nest; do not sum their durations. Adapter spans require adapter instrumentation.",
        logPath,
        summaryPath,
      };
      emit({ event: "run-end", status, durationMs: summary.durationMs });
      try {
        await writes;
        await fs.writeFile(
          summaryPath,
          JSON.stringify(summary, null, 2) + "\n",
          {
            mode: 0o600,
          },
        );
      } finally {
        await handle.close();
      }
      return summary;
    },
  };
}
