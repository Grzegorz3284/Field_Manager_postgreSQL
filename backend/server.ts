import { randomUUID } from "node:crypto";
import path from "node:path";
import { existsSync } from "node:fs";
import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { pinoHttp } from "pino-http";
import { rateLimit } from "express-rate-limit";
import type { Logger } from "pino";
import type { Config } from "./config/env";
import type { Db } from "./config/db";
import { errorHandler } from "./utils/http";
import { tooMany } from "./utils/errors";
import { csrfGuard, sessionCookieName, sessionMiddleware } from "./middleware/auth";
import { apiRouter } from "./routes/api";
import { createServices, type Services } from "./services";
import { Metrics } from "./utils/metrics";
import { timingSafeEqual } from "node:crypto";
import { notFound } from "./utils/errors";

export function createApp(db: Db, config: Config, logger: Logger, services?: Services) {
  const s = services ?? createServices(db, config, logger);
  const metrics = new Metrics();
  const app = express();
  app.disable("x-powered-by");
  if (config.trustProxy) app.set("trust proxy", config.trustProxy);

  app.use((req, _res, next) => {
    const incoming = req.get("x-request-id");
    req.ctx = {
      requestId: incoming && /^[A-Za-z0-9-]{8,64}$/.test(incoming) ? incoming : randomUUID(),
      ip: req.ip ?? null,
      userAgent: req.get("user-agent") ?? null,
      user: null,
      sessionId: null,
      source: "api",
    };
    next();
  });
  if (config.env !== "test") {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => (req as express.Request).ctx.requestId,
        customProps: (req) => ({ userId: (req as express.Request).ctx?.user?.id }),
      }),
    );
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", "data:"],
          connectSrc: ["'self'"],
          frameSrc: config.mapHosts.map((h) => `https://${h}`),
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          frameAncestors: ["'none'"],
          // Bez HTTPS (RPi w sieci lokalnej) przeglądarka nie wczytałaby skryptów.
          upgradeInsecureRequests: config.cookieSecure ? [] : null,
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );
  if (config.corsOrigins.length) {
    app.use("/api", (req, res, next) => {
      const origin = req.get("origin");
      if (origin && config.corsOrigins.includes(origin)) {
        res.setHeader("Access-Control-Allow-Origin", origin);
        res.setHeader("Access-Control-Allow-Credentials", "true");
        res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Requested-With, Idempotency-Key");
        res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE");
        res.setHeader("Vary", "Origin");
      }
      if (req.method === "OPTIONS") return res.status(204).end();
      next();
    });
  }

  app.use("/api", metrics.middleware());
  // K13: metryki tylko z tokenem (porównanie w stałym czasie); bez tokenu endpoint nie istnieje.
  app.get("/api/v1/metrics", (req, res) => {
    const token = config.metricsToken;
    const given = (req.get("authorization") ?? "").replace(/^Bearer /, "");
    if (!token || given.length !== token.length || !timingSafeEqual(Buffer.from(given), Buffer.from(token))) {
      throw notFound("Endpoint");
    }
    res.type("text/plain; version=0.0.4").send(metrics.render());
  });
  app.use(express.json({ limit: "100kb" }));
  app.use(cookieParser());
  app.use("/api", csrfGuard);
  app.use("/api", sessionMiddleware(s.auth, sessionCookieName(config.cookieSecure)));
  app.use(
    "/api",
    rateLimit({
      windowMs: 5 * 60_000,
      limit: config.env === "test" ? 100_000 : config.rateLimitPer5Min,
      keyGenerator: (req) => (req as express.Request).ctx.sessionId ?? `ip:${req.ip}`,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      validate: { keyGeneratorIpFallback: false },
      handler: () => {
        throw tooMany("Zbyt wiele żądań – zwolnij na chwilę");
      },
    }),
  );
  app.use("/api/v1", apiRouter(db, s, config));

  // Zbudowany frontend (frontend/build) z tej samej domeny co API (B.5).
  const frontendIndex = path.join(config.frontendDir, "index.html");
  if (existsSync(frontendIndex)) {
    app.use(express.static(config.frontendDir, { index: false, maxAge: "1h" }));
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(frontendIndex));
  }

  app.use(errorHandler(logger));
  return { app, services: s, metrics };
}
