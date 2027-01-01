import { createServer } from "node:https";
import type { AddressInfo } from "node:net";
import { createSecureContext, type SecureContext } from "node:tls";

// The HTTPS host of the kernel lab: the target and the reference host. The target starts it on a stock Node image with
// no packages, so this module imports only `node:` modules. The key and the certificate come as arguments in base64,
// because a sibling of the harness gets no files.
//
//   node https.ts <port> <key in base64> <certificate in base64> [address] [sites in base64]

/** The text that the HTTPS host writes when it listens. The harness waits for it. */
export const HTTPS_READY = "netdiag https ready";

/** A site of the HTTPS host that does not answer with the status 200 at once. Each field that is not set has the healthy value. */
export interface HttpsSite {
  /** The status of each reply. The default is 200. */
  readonly status?: number | undefined;
  /** The field `location` of each reply. */
  readonly location?: string | undefined;
  /** The time from a request to its reply, in milliseconds. The default is 0. */
  readonly delayMs?: number | undefined;
  /** The value `true` makes a site that takes the connection, and then sends nothing. The TLS handshake does not end. */
  readonly stalled?: boolean | undefined;
}

/** The sites of one HTTPS host by their names. A name that is not in the table is a healthy site. */
export type HttpsSites = Readonly<Record<string, HttpsSite>>;

/** The arguments of the HTTPS host: its port, and its key and certificate as PEM text. */
export interface HttpsArgs {
  readonly port: number;
  readonly key: string;
  readonly cert: string;
  /** The address that the host listens on. The default is `0.0.0.0`, each IPv4 address. The address `::` also takes IPv6. */
  readonly address?: string | undefined;
  /** The sites with a fault. Without them, each request gets the status 200. */
  readonly sites?: HttpsSites | undefined;
}

/** A started HTTPS host. */
export interface HttpsHost {
  readonly port: number;
  close(): Promise<void>;
}

const base64 = (text: string): string => Buffer.from(text, "utf8").toString("base64");
const text = (encoded: string): string => Buffer.from(encoded, "base64").toString("utf8");

/** The address of a host that gets no address: each IPv4 address of the host. */
const EACH_ADDRESS = "0.0.0.0";

/** This function gives the arguments of the HTTPS host. The sites come after the address, so a host with sites always gets an address. */
export function httpsArgs(args: HttpsArgs): string[] {
  const sites = args.sites === undefined ? [] : [args.address ?? EACH_ADDRESS, base64(JSON.stringify(args.sites))];
  return [String(args.port), base64(args.key), base64(args.cert), ...(sites.length > 0 ? sites : args.address === undefined ? [] : [args.address])];
}

/** This function reads the table of the sites. It throws a `RangeError` for a text that is not a table of sites. */
function sitesOf(encoded: string): HttpsSites {
  let table: unknown;
  try {
    table = JSON.parse(text(encoded));
  } catch {
    throw new RangeError("The sites of the HTTPS host are not JSON in base64.");
  }
  const isTable = (value: unknown): value is object => typeof value === "object" && value !== null && !Array.isArray(value);
  if (!isTable(table) || !Object.values(table).every(isTable)) throw new RangeError("The sites of the HTTPS host are not a table of sites.");
  return table as HttpsSites;
}

/** This function reads the arguments of the HTTPS host. It throws a `RangeError` for an argument that is not valid. */
export function parseHttpsArgs(argv: readonly string[]): HttpsArgs {
  const [port, key, cert, address, sites] = argv;
  const number = Number(port);
  if (!Number.isInteger(number) || number < 0 || number > 65_535) throw new RangeError(`The port "${port ?? ""}" is not a TCP port.`);
  if (key === undefined || cert === undefined) throw new RangeError("The HTTPS host needs a key and a certificate in base64.");
  return { port: number, key: text(key), cert: text(cert), ...(address === undefined ? {} : { address }), ...(sites === undefined ? {} : { sites: sitesOf(sites) }) };
}

/**
 * This function starts the HTTPS host on the address of its arguments, or on `host`. Each request gets a short text with the
 * status 200, or the reply of its site. The name in the TLS hello selects a stalled site, and the field `host` selects each other site.
 */
export function startHttps(args: HttpsArgs, host: string = args.address ?? EACH_ADDRESS): Promise<HttpsHost> {
  const sites = new Map(Object.entries(args.sites ?? {}));
  const identity = createSecureContext({ key: args.key, cert: args.cert });
  const hello = (name: string, done: (error: Error | null, context?: SecureContext) => void): void => {
    // with no call of `done`, the server sends no reply to the hello
    if (sites.get(name)?.stalled !== true) done(null, identity);
  };
  const server = createServer({ key: args.key, cert: args.cert, ...(sites.size === 0 ? {} : { SNICallback: hello }) }, (request, response) => {
    const site = sites.get((request.headers.host ?? "").replace(/:\d+$/, ""));
    const reply = (): void => {
      response.writeHead(site?.status ?? 200, { "content-type": "text/plain", ...(site?.location === undefined ? {} : { location: site.location }) });
      response.end("netdiag kernel lab\n");
    };
    if (site?.delayMs === undefined) reply();
    else setTimeout(reply, site.delayMs);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(args.port, host, () => {
      server.off("error", reject);
      resolve({
        port: (server.address() as AddressInfo).port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

if (import.meta.main) {
  const started = await startHttps(parseHttpsArgs(process.argv.slice(2)));
  process.stdout.write(`${HTTPS_READY} on the port ${started.port}\n`);
}
