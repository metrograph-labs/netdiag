import { scoredCause, STANDARD_CATALOG, type Catalog } from "@mark1russell7/netdiag";
import { wilson } from "@mark1russell7/rigor-statistics";
import { fault } from "../grammar.ts";
import { readVisit } from "../run.ts";
import { BARS_FOLDER } from "../worlds.ts";
import { SIM_PING_COUNT, type SimCase } from "./cases.ts";
import type { Medium } from "./network.ts";
import { simVisit } from "./world.ts";

// The detection floor of a path loss: the smallest share of lost packets that one check names as `path.loss` at the bar.
// The gate of the simulated world draws its shares from a band and visits a silent fault again. A user makes one check.
// Thus this sweep visits each case one time, at fixed shares, and a check with no lost packet counts as a miss.

/** The class that the sweep looks for. */
const LOSS_CLASS = "path.loss";

/**
 * The shares of the sweep: the chance that a hop drops a packet in one direction. Above the largest share, most lookups
 * and connects fail too, so a check can name a silent resolver in place of the loss. That is not a floor.
 */
export const FLOOR_SHARES: readonly number[] = [0.02, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5];

/** The least share of the checks that names the loss, at the low end of the Wilson interval. */
export const FLOOR_BAR = 0.9;

/** The number of checks of one share in one cell of the sweep. */
export const FLOOR_CASES = 400;

/** The places of a path loss, from the network of the client to the network of the target. */
const FLOOR_PLACES = ["lan", "gateway", "provider", "transit", "remote"] as const;

/** The directions of a loss: in each direction, or in one direction only. */
export type FloorDirection = "both" | "one";

/** The file of the points and the floors of the sweep. */
export const FLOOR_FILE: URL = new URL("loss-floor.json", BARS_FOLDER);

/** A cell of the sweep: the medium of the client, the directions of the loss, IPv6, and the echo requests to each address. */
export interface FloorCell {
  readonly medium: Medium;
  readonly direction: FloorDirection;
  /** True when the hosts have an address of each family. Then a check sends its echo requests two times as often. */
  readonly ipv6: boolean;
  readonly pings: number;
}

/**
 * The kinds of check of the sweep. The first host has the two families, and the second host has IPv4 only. The third kind
 * is as the second, with two times the echo requests. It tells if the count of the requests or the family makes the floor.
 */
const FLOOR_CHECKS: readonly Pick<FloorCell, "ipv6" | "pings">[] = [
  { ipv6: true, pings: SIM_PING_COUNT },
  { ipv6: false, pings: SIM_PING_COUNT },
  { ipv6: false, pings: 2 * SIM_PING_COUNT },
];

/** The cells of the sweep. */
export const FLOOR_CELLS: readonly FloorCell[] = (["wired", "wifi"] as const).flatMap((medium) =>
  (["both", "one"] as const).flatMap((direction) => FLOOR_CHECKS.map((each) => ({ medium, direction, ...each }))),
);

/** The result of one share in one cell. */
export interface FloorPoint {
  readonly share: number;
  /** The number of the checks. */
  readonly cases: number;
  /** The checks that name `path.loss`. */
  readonly hits: number;
  /** The low end of the Wilson interval of the hits. */
  readonly low: number;
  /** The checks where the fault dropped no packet. No method can find the loss in them. */
  readonly silent: number;
  /** The other causes that the checks name, with their counts. */
  readonly others: Readonly<Record<string, number>>;
}

/**
 * This function gives the cases of one share in one cell. The places and the one direction take turns.
 * The seeds do not depend on the cell, so two cells differ by their kind of check, not by their draws.
 */
export function floorCases(cell: FloorCell, share: number, n: number = FLOOR_CASES): readonly SimCase[] {
  return Array.from({ length: n }, (_, index) => {
    const place = FLOOR_PLACES[index % FLOOR_PLACES.length] ?? "transit";
    const turn = Math.floor(index / FLOOR_PLACES.length);
    const direction = cell.direction === "both" ? "both" : turn % 2 === 0 ? "out" : "back";
    const id = `floor/${cell.medium}/${cell.direction}/${cell.ipv6 ? "dual" : "ipv4"}/${share}#${index + 1}`;
    return { id, truth: LOSS_CLASS, signs: [], term: fault("path/loss", { place, direction, share }), medium: cell.medium, ipv6: cell.ipv6, history: "unknown", logs: false, seed: `sim:floor/${share}#${index + 1}` };
  });
}

/** This function makes one check of each case of one share in one cell, and it counts the checks that name the loss. */
export async function floorPoint(cell: FloorCell, share: number, n: number = FLOOR_CASES, catalog: Catalog = STANDARD_CATALOG): Promise<FloorPoint> {
  let hits = 0;
  let silent = 0;
  const others: Record<string, number> = {};
  for (const labCase of floorCases(cell, share, n)) {
    const made = await simVisit(labCase, { most: 1, pings: cell.pings });
    if (made.silent.length > 0) {
      silent += 1;
      continue;
    }
    const run = readVisit(labCase, 0, made.visit, catalog);
    const cause = run.status === "read" ? scoredCause(run.record) : "no-read";
    if (cause === LOSS_CLASS) hits += 1;
    else others[cause] = (others[cause] ?? 0) + 1;
  }
  return { share, cases: n, hits, low: Math.floor(1000 * wilson(hits, n).low) / 1000, silent, others };
}

/**
 * This function gives the floor of the points of one cell. It is the smallest share whose low end is at the bar. Each
 * larger share of the sweep is at the bar too. The value is `undefined` when the largest share is below the bar.
 */
export function floorOf(points: readonly FloorPoint[], bar: number = FLOOR_BAR): number | undefined {
  let floor: number | undefined;
  for (const point of [...points].sort((a, b) => b.share - a.share)) {
    if (point.low < bar) break;
    floor = point.share;
  }
  return floor;
}

/** A cell of the sweep with its floor and its points. */
export interface FloorRow extends FloorCell {
  readonly floor: number | undefined;
  readonly points: readonly FloorPoint[];
}

/** This function gives the row of one cell: the points of the shares and the floor. */
export async function floorRow(cell: FloorCell, shares: readonly number[] = FLOOR_SHARES, catalog: Catalog = STANDARD_CATALOG): Promise<FloorRow> {
  const points: FloorPoint[] = [];
  for (const share of shares) points.push(await floorPoint(cell, share, FLOOR_CASES, catalog));
  return { ...cell, floor: floorOf(points), points };
}

/** This function gives the text of the file `bars/loss-floor.json`: the bar, then one line for each point of each cell. */
export function floorText(rows: readonly FloorRow[]): string {
  const cells = rows.map(({ points, floor, ...cell }) => {
    const lines = points.map((point) => `        ${JSON.stringify(point)}`).join(",\n");
    return `    {\n      "cell": ${JSON.stringify(cell)},\n      "floor": ${floor ?? null},\n      "points": [\n${lines}\n      ]\n    }`;
  });
  return `{\n  "bar": ${FLOOR_BAR},\n  "cells": [\n${cells.join(",\n")}\n  ]\n}\n`;
}

/** This function gives the table of the floors, for the summary of the command. */
export function floorSummary(rows: readonly FloorRow[]): string {
  const lines = rows.map((row) => {
    const at = row.points.find((point) => point.share === row.floor);
    return `| ${row.medium} | ${row.direction} | ${row.ipv6 ? "IPv4 and IPv6" : "IPv4"} | ${row.pings} | ${row.floor ?? "none"} | ${at === undefined ? "–" : `${at.hits} of ${at.cases}`} | ${at?.low ?? "–"} |`;
  });
  return [
    "## The detection floor of a path loss",
    "",
    `The floor is the smallest share of lost packets where one check names \`path.loss\` with a low end of ${FLOOR_BAR} or more.`,
    "",
    "| Medium | Directions | Families | Requests to each address | Floor | Hits | Low end |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...lines,
    "",
  ].join("\n");
}
