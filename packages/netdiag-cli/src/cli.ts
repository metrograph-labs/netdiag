import { DEFAULT_MTR_CYCLES, DEFAULT_PING_COUNT, MAX_MTR_CYCLES, MAX_PING_COUNT } from "@mark1russell7/netdiag/tools";
import { createProcedureCli, type Print, type ProcedureCli, type Terminal } from "@procedures/cli-kit";
import { defineProcedure } from "@procedures/client";
import { z } from "zod";
import type { NamesReport } from "@mark1russell7/netdiag";
import { check, systemDeps } from "./check.ts";
import { formatNames, names, systemNamesDeps, type NamesCommandOptions } from "./names.ts";
import type { CheckOptions } from "./plan.ts";
import { formatReport, type CheckReport } from "./report.ts";
import { SCHEMES } from "./scheme.ts";
import { inRunSpan, startTelemetry } from "./telemetry.ts";
import { packageVersion } from "./version.ts";

export { packageVersion } from "./version.ts";

// The command line of netdiag. `@procedures/cli-kit` makes the flags from the input schema of the command `check`, and
// gives the help, `--json` and the exit code.

/** The name of the program. */
export const PROGRAM = "netdiag";

/** The options of `createNetdiagCli`. */
export interface NetdiagCliOptions {
  /** The function that operates one check. A test gives a fake. */
  readonly check: (options: CheckOptions, signal: AbortSignal | undefined) => Promise<CheckReport>;
  /** The function that looks up the parts of names. Without it, the program has no command `names`. A test gives a fake. */
  readonly names?: ((options: NamesCommandOptions, signal: AbortSignal | undefined) => Promise<NamesReport>) | undefined;
  /** The version that `--version` shows. */
  readonly version?: string | undefined;
  /** The output of the program. The default writes plain text to the console. */
  readonly print?: Print | undefined;
  /** The terminal state. The program asks for a missing target only in a terminal. */
  readonly terminal?: Terminal | undefined;
}

const CHECK_INPUT = z.object({
  target: z.string().min(1).describe("The host to check: a DNS name, an IP address, host:port or a URL"),
  port: z.number().int().min(1).max(65535).optional().describe("The port of the HTTP request. The default is the port of the scheme"),
  scheme: z.enum(SCHEMES).optional().describe("The scheme of the HTTP request: http or https. The default is https"),
  path: z.string().optional().describe("The path of the HTTP request. The default is /"),
  reference: z.array(z.string()).optional().describe("A host that works, for a comparison. Give the flag again for more hosts"),
  resolver: z.string().optional().describe("The address of the DNS resolver. The default is the first resolver of this computer"),
  gateway: z.string().optional().describe("The IP address of the default gateway. The check pings it"),
  grant: z.array(z.string()).optional().describe("A CIDR range that you own. The check can probe each address in it"),
  pingCount: z
    .number()
    .int()
    .min(0)
    .max(MAX_PING_COUNT)
    .optional()
    .describe(`The number of echo requests to each address. The default is ${DEFAULT_PING_COUNT}`),
  mtu: z
    .boolean()
    .optional()
    .describe("Search the MTU of the path to each address. The default searches only after a time-out of TLS or HTTP. --no-mtu starts no search"),
  mtrCycles: z
    .number()
    .int()
    .min(0)
    .max(MAX_MTR_CYCLES)
    .optional()
    .describe(`The number of cycles of mtr to each address. The default 0 starts no mtr, and --owners sets ${DEFAULT_MTR_CYCLES}`),
  owners: z
    .boolean()
    .optional()
    .describe("Look up the owner network of each hop of mtr in RDAP, and its origin AS in the DNS of Team Cymru. It grants these hosts"),
  certLogs: z
    .boolean()
    .optional()
    .describe("Look up a name with a private root in the logs of Certificate Transparency. It sends the name to crt.sh, and grants that host"),
  history: z
    .boolean()
    .optional()
    .describe("Compare the check with the last good check of each host. A good check keeps keyed hashes in the data folder of the user. --no-history does neither"),
});

const NAMES_INPUT = z.object({
  names: z.array(z.string().min(1)).min(1).describe("The names to look up, for example the host names of the URLs of a service"),
  resolver: z.string().optional().describe("The address of the DNS resolver. The default is the first resolver of this computer"),
  tls: z.boolean().optional().describe("Send one TLS handshake to each name, for the root CA of its certificate. The default is true. --no-tls sends none"),
});

/** This function makes the command line of netdiag with the command `check`, and the command `names` when the options give it. */
export function createNetdiagCli(options: NetdiagCliOptions): ProcedureCli {
  const procedure = defineProcedure({
    path: ["check"],
    input: CHECK_INPUT,
    output: z.custom<CheckReport>(),
    metadata: {
      description: "Check a target, and show the probable causes of a fault and the next step",
      args: ["target"],
      effects: { reads: ["network", "filesystem"], writes: ["process", "filesystem"], destructive: false },
    },
    handler: (input, context) => options.check(input, context.signal),
  });
  const lookup = options.names;
  const namesProcedure =
    lookup === undefined
      ? undefined
      : defineProcedure({
          path: ["names"],
          input: NAMES_INPUT,
          output: z.custom<NamesReport>(),
          metadata: {
            description: "Look up the DNS zones, the registrar of each zone and the root CA of each name",
            args: ["names"],
            effects: { reads: ["network"], writes: [], destructive: false },
          },
          handler: (input, context) => lookup(input, context.signal),
        });
  return createProcedureCli({
    name: PROGRAM,
    version: options.version,
    description: "the probable causes of a network fault, and the next step",
    procedures: namesProcedure === undefined ? [procedure] : [procedure, namesProcedure],
    format: { check: (result) => formatReport(result as CheckReport), names: (result) => formatNames(result as NamesReport) },
    print: options.print,
    terminal: options.terminal,
  });
}

/**
 * This function operates the command line on this computer, and gives the exit code. The run is one span of a trace
 * (`./telemetry.ts`). The stop of the context flushes the spans before the program ends.
 */
export async function main(argv: readonly string[]): Promise<number> {
  const version = packageVersion();
  const telemetry = await startTelemetry({ version });
  try {
    const cli = createNetdiagCli({
      version,
      check: (options, signal) => check(options, { ...systemDeps(), signal }),
      names: (options, signal) => names(options, { ...systemNamesDeps(), signal }),
    });
    return await inRunSpan(() => cli.run(argv));
  } finally {
    await telemetry.shutdown();
  }
}
