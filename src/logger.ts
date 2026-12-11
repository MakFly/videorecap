import pino from "pino";
import pretty from "pino-pretty";

const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info");

/** Readable colored lines in a terminal (or LOG_PRETTY=1), JSON lines otherwise. */
export const log =
  process.stdout.isTTY || process.env.LOG_PRETTY === "1"
    ? pino(
        { level },
        pretty({
          colorize: true,
          translateTime: "HH:MM:ss",
          ignore: "pid,hostname",
          singleLine: true,
        }),
      )
    : pino({ level });
