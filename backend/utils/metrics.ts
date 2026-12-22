// K13: podstawowe metryki w formacie Prometheus (bez zewnętrznych zależności).
// Etykiety: metoda, wzorzec trasy (nie surowy URL – bez identyfikatorów), klasa statusu.
import type { RequestHandler } from "express";

const BUCKETS = [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5];

interface Series {
  count: number;
  sum: number;
  buckets: number[];
}

export class Metrics {
  private requests = new Map<string, Series>();
  private readonly startedAt = Date.now();

  middleware(): RequestHandler {
    return (req, res, next) => {
      const start = process.hrtime.bigint();
      res.on("finish", () => {
        const seconds = Number(process.hrtime.bigint() - start) / 1e9;
        // baseUrl zagnieżdżonego routera zawiera wartości parametrów (np. UUID zboru) – zamieniamy na :id,
        // żeby etykiety nie zawierały identyfikatorów i nie mnożyły serii.
        const route = req.route?.path
          ? `${req.baseUrl}${req.route.path}`.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ":id")
          : "unmatched";
        const key = `method="${req.method}",route="${route}",status="${Math.floor(res.statusCode / 100)}xx"`;
        const s = this.requests.get(key) ?? { count: 0, sum: 0, buckets: BUCKETS.map(() => 0) };
        s.count++;
        s.sum += seconds;
        BUCKETS.forEach((b, i) => {
          if (seconds <= b) s.buckets[i]!++;
        });
        this.requests.set(key, s);
      });
      next();
    };
  }

  render(): string {
    const lines = [
      "# HELP fm_http_request_duration_seconds Czas obsługi żądań HTTP",
      "# TYPE fm_http_request_duration_seconds histogram",
    ];
    for (const [labels, s] of this.requests) {
      BUCKETS.forEach((b, i) => lines.push(`fm_http_request_duration_seconds_bucket{${labels},le="${b}"} ${s.buckets[i]}`));
      lines.push(`fm_http_request_duration_seconds_bucket{${labels},le="+Inf"} ${s.count}`);
      lines.push(`fm_http_request_duration_seconds_sum{${labels}} ${s.sum.toFixed(6)}`);
      lines.push(`fm_http_request_duration_seconds_count{${labels}} ${s.count}`);
    }
    const mem = process.memoryUsage();
    lines.push(
      "# TYPE fm_process_uptime_seconds gauge",
      `fm_process_uptime_seconds ${((Date.now() - this.startedAt) / 1000).toFixed(0)}`,
      "# TYPE fm_process_resident_memory_bytes gauge",
      `fm_process_resident_memory_bytes ${mem.rss}`,
    );
    return lines.join("\n") + "\n";
  }
}
