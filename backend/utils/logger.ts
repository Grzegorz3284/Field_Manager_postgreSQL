import pino from "pino";

// Logi JSON; nigdy haseł, tokenów ani cookie (redakcja na wszelki wypadek).
export function createLogger(level: string, pretty = false) {
  return pino({
    level,
    redact: {
      paths: [
        "req.headers.cookie",
        "req.headers.authorization",
        'res.headers["set-cookie"]',
        "*.password",
        "*.currentPassword",
        "*.newPassword",
        "*.temporaryPassword",
      ],
      censor: "[ukryte]",
    },
    ...(pretty ? { transport: { target: "pino-pretty", options: { colorize: true } } } : {}),
  });
}
