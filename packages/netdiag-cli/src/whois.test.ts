import { createServer, type Server, type Socket } from "node:net";
import type { WhoisRequest } from "@mark1russell7/netdiag";
import { HostScheduler } from "polite-crawler/politeness";
import { afterEach, describe, expect, it } from "vitest";
import { nodeWhoisSocket, WHOIS_REST_MS, whoisPort, type WhoisPace, type WhoisSocket } from "./whois.ts";

// The port of WHOIS with a fake socket and a clock that does not wait, and the socket of `node:net` with a server on
// the loopback address of this computer. No test sends a packet to another computer.

/** A pace on a clock that moves forward at each wait, so a rest of a server ends at once. */
function fakePace(): { readonly pace: WhoisPace; readonly now: () => number } {
  let time = 0;
  const clock = {
    now: () => time,
    sleep: (ms: number) => {
      time += ms;
      return Promise.resolve();
    },
  };
  return { pace: { scheduler: new HostScheduler(clock, 2) }, now: clock.now };
}

const REQUEST: WhoisRequest = { host: "whois.example", query: "example.edu", what: "the registration of example.edu" };

const signal = new AbortController().signal;

describe("the port of WHOIS over polite-crawler", () => {
  it("sends the host and the query to the socket, and gives its answer", async () => {
    const calls: string[] = [];
    const socket: WhoisSocket = (host, query) => {
      calls.push(`${host} ${query}`);
      return Promise.resolve("Domain Name: EXAMPLE.EDU\n");
    };
    const { pace } = fakePace();
    expect(await whoisPort(pace, socket)(REQUEST, signal)).toBe("Domain Name: EXAMPLE.EDU\n");
    expect(calls).toEqual(["whois.example example.edu"]);
  });

  it("rests a server between two queries", async () => {
    const times: number[] = [];
    const { pace, now } = fakePace();
    const socket: WhoisSocket = () => {
      times.push(now());
      return Promise.resolve("");
    };
    const port = whoisPort(pace, socket);
    await port(REQUEST, signal);
    await port(REQUEST, signal);
    expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(WHOIS_REST_MS);
  });

  it("throws when the socket throws", async () => {
    const { pace } = fakePace();
    await expect(whoisPort(pace, () => Promise.reject(new Error("connect ECONNREFUSED")))(REQUEST, signal)).rejects.toThrow("ECONNREFUSED");
  });
});

describe("the socket of node:net", () => {
  let server: Server | undefined;
  const open = new Set<Socket>();

  afterEach(async () => {
    for (const socket of open) socket.destroy();
    open.clear();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = undefined;
  });

  /** This function starts a server on the loopback address. Each connection goes to `handle`. It gives the port. */
  async function serve(handle: (socket: Socket) => void): Promise<number> {
    server = createServer((socket) => {
      open.add(socket);
      handle(socket);
    });
    await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("The server has no port.");
    return address.port;
  }

  it("sends the query and a CR LF, and reads the answer until the server closes the connection", async () => {
    const port = await serve((socket) => {
      let text = "";
      socket.on("data", (chunk: Buffer) => {
        text += chunk.toString("utf8");
        if (text.endsWith("\r\n")) socket.end(`query: ${JSON.stringify(text)}\nDomain Name: EXAMPLE.EDU\n`);
      });
    });
    const answer = await nodeWhoisSocket({ port })("127.0.0.1", "example.edu", signal);
    expect(answer).toBe('query: "example.edu\\r\\n"\nDomain Name: EXAMPLE.EDU\n');
  });

  it("gets the answer of a server that closes a half-closed connection with no answer, as whois.iana.org does", async () => {
    const port = await serve((socket) => {
      let ended = false;
      socket.on("end", () => {
        ended = true;
        socket.destroy();
      });
      socket.on("data", () => setTimeout(() => (ended ? undefined : socket.end("domain: EDU\nwhois: whois.educause.edu\n")), 20));
    });
    await expect(nodeWhoisSocket({ port })("127.0.0.1", "edu", signal)).resolves.toBe("domain: EDU\nwhois: whois.educause.edu\n");
  });

  it("refuses an empty answer, so that the lookup does not read it as an answer with no record", async () => {
    const port = await serve((socket) => socket.on("data", () => socket.end()));
    await expect(nodeWhoisSocket({ port })("127.0.0.1", "edu", signal)).rejects.toThrow("The WHOIS server 127.0.0.1 closed the connection with no answer.");
  });

  it("refuses an answer that is longer than the limit", async () => {
    const port = await serve((socket) => socket.end("x".repeat(200)));
    await expect(nodeWhoisSocket({ port, maxBytes: 100 })("127.0.0.1", "example.edu", signal)).rejects.toThrow(/longer than 100 bytes/);
  });

  it("stops at the time limit when the server does not close the connection", async () => {
    const port = await serve(() => undefined);
    await expect(nodeWhoisSocket({ port, timeoutMs: 50 })("127.0.0.1", "example.edu", signal)).rejects.toThrow(/no complete answer in 50 ms/);
  });

  it("stops on the signal, and sends no query after an abort", async () => {
    const port = await serve(() => undefined);
    const controller = new AbortController();
    const pending = nodeWhoisSocket({ port })("127.0.0.1", "example.edu", controller.signal);
    controller.abort(new Error("stopped"));
    await expect(pending).rejects.toThrow("stopped");
    await expect(nodeWhoisSocket({ port })("127.0.0.1", "example.edu", controller.signal)).rejects.toThrow("stopped");
  });
});
