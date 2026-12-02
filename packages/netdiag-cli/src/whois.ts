import { connect } from "node:net";
import { WHOIS_PORT, type WhoisQuery } from "@mark1russell7/netdiag";
import { HostScheduler, realClock } from "polite-crawler/politeness";

// The port of the WHOIS lookups: one TCP connection to port 43 for each query (RFC 3912). The scheduler of
// `polite-crawler` keeps one query in progress for each server, and a rest between two queries of the same server.

/** The rest of a WHOIS server between two queries, in milliseconds. The terms of many servers forbid fast queries. */
export const WHOIS_REST_MS = 2_000;

/** The time limit of one WHOIS query, in milliseconds. */
export const WHOIS_TIMEOUT_MS = 10_000;

/** The largest answer of one WHOIS query, in bytes: 64 KiB. */
export const WHOIS_MAX_BYTES = 65_536;

/** The number of WHOIS servers that the scheduler of `systemWhois` sends queries to at the same time. */
export const WHOIS_ACTIVE_HOSTS = 2;

/** One query over a socket: the host, the text of the query and the signal. It gives the text of the answer. A test gives a fake socket. */
export type WhoisSocket = (host: string, query: string, signal: AbortSignal) => Promise<string>;

/** The limits of a WHOIS socket. */
export interface WhoisSocketLimits {
  /** The TCP port. The default is `WHOIS_PORT`. */
  readonly port?: number | undefined;
  /** The time limit of the query, in milliseconds. The default is `WHOIS_TIMEOUT_MS`. */
  readonly timeoutMs?: number | undefined;
  /** The largest answer, in bytes. The default is `WHOIS_MAX_BYTES`. */
  readonly maxBytes?: number | undefined;
}

/**
 * This function makes a WHOIS socket over `node:net`. The socket sends the query and a CR LF, and reads the answer
 * until the server closes the connection. It keeps its side open after the query. It rejects on a time-out, on an
 * empty answer, on an answer that is too long and on the signal.
 */
export function nodeWhoisSocket(limits: WhoisSocketLimits = {}): WhoisSocket {
  const port = limits.port ?? WHOIS_PORT;
  const timeoutMs = limits.timeoutMs ?? WHOIS_TIMEOUT_MS;
  const maxBytes = limits.maxBytes ?? WHOIS_MAX_BYTES;
  return (host, query, signal) =>
    new Promise<string>((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      const socket = connect({ host, port });
      const stop = (error: unknown): void => {
        signal.removeEventListener("abort", abort);
        socket.destroy();
        reject(error);
      };
      const abort = (): void => stop(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      socket.setTimeout(timeoutMs, () => stop(new Error(`The WHOIS server ${host} gave no complete answer in ${timeoutMs} ms.`)));
      // The socket keeps its side open after the query: whois.iana.org closes a half-closed connection with no answer.
      socket.on("connect", () => socket.write(`${query}\r\n`));
      socket.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > maxBytes) stop(new Error(`The answer of the WHOIS server ${host} is longer than ${maxBytes} bytes.`));
        else chunks.push(chunk);
      });
      socket.on("error", (error) => stop(error));
      socket.on("close", () => {
        signal.removeEventListener("abort", abort);
        if (size > maxBytes) return;
        if (size === 0) reject(new Error(`The WHOIS server ${host} closed the connection with no answer.`));
        else resolve(Buffer.concat(chunks).toString("utf8"));
      });
    });
}

/** The pace of a WHOIS port: a scheduler of `polite-crawler` and the rest of a server after each query. */
export interface WhoisPace {
  readonly scheduler: HostScheduler;
  /** The rest of a server after each query, in milliseconds. The default is `WHOIS_REST_MS`. */
  readonly restMs?: number | undefined;
}

/** This function makes the port of the WHOIS lookups from a pace and a socket. A test gives a fake socket. */
export function whoisPort(pace: WhoisPace, socket: WhoisSocket): WhoisQuery {
  const restMs = pace.restMs ?? WHOIS_REST_MS;
  return (request, signal) => pace.scheduler.run(request.host, async () => ({ value: await socket(request.host, request.query, signal), delayMs: restMs }), signal);
}

/** This function gives the port of this computer: a socket of `node:net`, with the pace of `polite-crawler` on the real clock. */
export function systemWhois(): WhoisQuery {
  return whoisPort({ scheduler: new HostScheduler(realClock, WHOIS_ACTIVE_HOSTS) }, nodeWhoisSocket());
}
