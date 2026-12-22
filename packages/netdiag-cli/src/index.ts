/**
 * The entry of `@mark1russell7/netdiag-cli`: the command line of netdiag.
 *
 * The program `netdiag` has the commands `check` and `names`. The pure parts are also exports. They are the plan of a check with
 * its scope rule, the report, the text of the report and the choice of the next step.
 */
export { SCHEMES, isScheme, type Scheme } from "./scheme.ts";
export { planCheck, type CheckOptions, type CheckPlan, type PlanSystem } from "./plan.ts";
export { ADD_GATEWAY, ADD_REFERENCE, NEXT_PROBES, TOP_CAUSES, nextSteps, stepText, type NextProbe, type NextProbeKind, type NextStep } from "./next.ts";
export {
  CHECK_FORMAT,
  MAX_REPORT_PROBLEMS,
  PATH_LOSS_FAULT,
  formatReport,
  hopText,
  hopsText,
  networkName,
  originAsText,
  originLines,
  originText,
  ownerText,
  percentOf,
  readCheckReport,
  reportOf,
  subjectText,
  type CheckFact,
  type CheckProblem,
  type CheckReport,
} from "./report.ts";
export { check, isGoodCheck, systemDeps, type CheckDeps } from "./check.ts";
export { HISTORY_FORMAT, HISTORY_KEY_FILE, dataFolder, openHistory, type HistoryStore, type HistoryStoreOptions } from "./history-store.ts";
export type { PrivateFileSystem, RunProgram } from "./private-file.ts";
export { formatNames, names, systemNamesDeps, type NamesCommandOptions, type NamesDeps } from "./names.ts";
export { CERT_LOGS_SOURCE, RDAP_ACTIVE_HOSTS, RDAP_SOURCE, rdapPort, systemRdap, userAgentOf } from "./rdap.ts";
export { WHOIS_ACTIVE_HOSTS, WHOIS_MAX_BYTES, WHOIS_REST_MS, WHOIS_TIMEOUT_MS, nodeWhoisSocket, systemWhois, whoisPort, type WhoisPace, type WhoisSocket, type WhoisSocketLimits } from "./whois.ts";
export { PROGRAM, createNetdiagCli, main, packageVersion, type NetdiagCliOptions } from "./cli.ts";
