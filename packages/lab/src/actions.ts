import { chooseAction, diagnose, harmfulOf, ruleOf, STANDARD_ACTIONS, STANDARD_CATALOG, STANDARD_POLICY, type ActionKind, type ActionPolicy, type Catalog, type LabBars } from "@mark1russell7/netdiag";
import { binomialTest, holm, wilson } from "@mark1russell7/rigor-statistics";
import { percent, type LaterClass } from "./report.ts";
import { evidenceOfLabel, type CaseBase, type CaseRun } from "./run.ts";

// The gate of the actions of the loopback lab and the kernel lab. The simulated world fits the policy of the actions, so
// its gate reads the policy on a model. These two labs read it on real sockets and real kernels. A lab has few rounds.
// Thus the gate takes the bars of the classes, and it has no bars of its own.

/** The largest part of the harmful actions that a class can have, as in the simulated world. */
export const LAB_HARM_LIMIT = 0.05;

/** The level of the test that a class has more harmful actions than the limit, after the Holm correction over the classes. */
const HARM_LEVEL = 0.05;

/** The action of one read of a lab. */
export interface LabAction {
  readonly case: string;
  readonly round: number;
  readonly truth: string;
  readonly taken: ActionKind;
  readonly correct: ActionKind;
  readonly harmful: boolean;
}

/**
 * This function gives the action of the policy for each read of a lab. The correct action is the action of the rule of
 * the cause of the case, with its `variant`. A run with no read has no action.
 */
export function labActions(cases: readonly CaseBase[], runs: readonly CaseRun[], policy: ActionPolicy = STANDARD_POLICY, catalog: Catalog = STANDARD_CATALOG): readonly LabAction[] {
  const byId = new Map(cases.map((each) => [each.id, each]));
  return runs.flatMap((run) => {
    const labCase = byId.get(run.case);
    if (run.status !== "read" || labCase === undefined) return [];
    const rule = ruleOf(STANDARD_ACTIONS, labCase.truth, labCase.variant?.reach, labCase.variant?.degree);
    const taken = chooseAction(catalog, diagnose(catalog, run.evidence.map(evidenceOfLabel)), STANDARD_ACTIONS, policy).action.kind;
    return [{ case: run.case, round: run.round, truth: labCase.truth, taken, correct: rule.action.kind, harmful: harmfulOf(catalog, rule).includes(taken) }];
  });
}

/** The verdict of the gate on the actions of one class. */
export interface LabActionVerdict {
  readonly hypothesis: string;
  readonly cases: number;
  readonly correct: number;
  /** The low end of the Wilson interval of the correct actions. */
  readonly low: number;
  /** The bar of the class, or `undefined` when the gate does not hold the correct actions of the class. */
  readonly bar: number | undefined;
  readonly harmful: number;
  readonly pass: boolean;
}

/** The result of the gate of the actions. */
export interface LabActionGate {
  readonly pass: boolean;
  readonly verdicts: readonly LabActionVerdict[];
}

/**
 * This function gives the gate of the actions of a lab.
 *
 * - The low end of the correct actions of a class must be at the bar of the class or over it. The bar comes from the
 *   diagnoses of the class. Thus the gate fails when the policy takes a wrong action from a correct diagnosis.
 * - A class with no bar, and a class in `open`, has no limit of its correct actions.
 * - The harmful actions of each class must agree with the limit of 5 %. An exact binomial test decides it, because one
 *   round of a random fault can give a harmful action by chance.
 */
export function labActionGate(actions: readonly LabAction[], bars: LabBars = {}, open: readonly LaterClass[] = []): LabActionGate {
  const classes = [...new Set(actions.map((each) => each.truth))];
  const held = new Set(classes.filter((label) => !open.some((each) => each.hypothesis === label)));
  const rows = classes.map((hypothesis) => {
    const mine = actions.filter((each) => each.truth === hypothesis);
    const correct = mine.filter((each) => each.taken === each.correct).length;
    return { hypothesis, cases: mine.length, correct, low: wilson(correct, mine.length).low, bar: held.has(hypothesis) ? bars[hypothesis] : undefined, harmful: mine.filter((each) => each.harmful).length };
  });
  const chances = holm(rows.map((row) => binomialTest(row.harmful, row.cases, LAB_HARM_LIMIT, "greater")));
  const verdicts = rows.map((row, index) => ({ ...row, pass: (row.bar === undefined || row.low >= row.bar) && (chances[index]?.adjusted ?? 1) >= HARM_LEVEL }));
  return { pass: verdicts.every((each) => each.pass), verdicts };
}

/** This function gives the gate of the actions as Markdown, with each wrong action and each open class. */
export function labActionsMarkdown(actions: readonly LabAction[], gate: LabActionGate, open: readonly LaterClass[] = []): string {
  const lines = [`### The gate of the actions: ${gate.pass ? "pass" : "fail"}`, "", "| Hypothesis | Cases | Correct | Low end | Bar | Harmful | Status |", "| --- | ---: | ---: | ---: | ---: | ---: | --- |"];
  for (const each of gate.verdicts) lines.push(`| \`${each.hypothesis}\` | ${each.cases} | ${each.correct} | ${percent(each.low)} | ${percent(each.bar)} | ${each.harmful} | ${each.pass ? "pass" : "fail"} |`);
  lines.push("");
  for (const each of actions) if (each.taken !== each.correct) lines.push(`- \`${each.case}#${each.round}\`: the action is \`${each.taken}\`${each.harmful ? " (harmful)" : ""}, and the correct action is \`${each.correct}\`.`);
  for (const each of open) lines.push(`- \`${each.hypothesis}\` has no bar for its actions: ${each.reason}`);
  return `${lines.join("\n")}\n`;
}
