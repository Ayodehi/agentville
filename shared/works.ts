// What the village builds: works that grow, stage by stage, with how the
// village is used. Each is read from the Chronicle, so nothing more is kept:
// the garden grows with the longest run of days worked, the farm with turns
// finished, and the keep with the village's level.

import { levelOf } from "./levels.ts";
import type { Stats } from "./stats.ts";

export const WORK_IDS = ["garden", "farm", "keep"] as const;
export type WorkId = (typeof WORK_IDS)[number];

export interface Work {
  id: WorkId;
  name: string;
  /** What each stage is called, first stage first. */
  stages: string[];
  /** The figure at which each stage is reached. */
  steps: number[];
  /** The number it is judged on. */
  metric: (stats: Stats) => number;
  /** What a stage asks for, in words. */
  what: (figure: number) => string;
}

export const WORKS: Work[] = [
  {
    id: "garden",
    name: "The garden",
    stages: ["Ground broken", "First shoots", "In bloom", "Flourishing", "A grand garden"],
    steps: [1, 3, 7, 14, 30],
    metric: (stats) => stats.streak.best,
    what: (n) => (n === 1 ? "A day's work in the village" : `Work on ${n} days running`),
  },
  {
    id: "farm",
    name: "The farm",
    stages: ["Ploughed", "Sown", "Growing", "A working farm", "A thriving farm"],
    steps: [25, 100, 400, 1500, 5000],
    metric: (stats) => stats.lifetime.turns,
    what: (n) => `${n.toLocaleString("en-US")} turns finished`,
  },
  {
    id: "keep",
    name: "The keep",
    stages: ["Pegged out", "Walls rising", "Walled", "A keep", "A proud keep"],
    steps: [5, 10, 20, 35, 50],
    metric: (stats) => levelOf(stats.lifetime.xp),
    what: (n) => `The village at level ${n}`,
  },
];

/** How many stages of a work are built: 0 for a bare plot. */
export const stageOf = (work: Work, stats: Stats): number => work.steps.filter((step) => work.metric(stats) >= step).length;

export interface WorkView {
  id: Work["id"];
  name: string;
  stage: number;
  stages: number;
  /** What the present stage is called; absent for a bare plot. */
  title?: string;
  value: number;
  /** The next stage, its figure and what it asks for; absent once finished. */
  next?: { title: string; figure: number; what: string };
}

export function workViews(stats: Stats): WorkView[] {
  return WORKS.map((work) => {
    const stage = stageOf(work, stats);
    return {
      id: work.id,
      name: work.name,
      stage,
      stages: work.steps.length,
      ...(stage > 0 ? { title: work.stages[stage - 1]! } : {}),
      value: work.metric(stats),
      ...(stage < work.steps.length ? { next: { title: work.stages[stage]!, figure: work.steps[stage]!, what: work.what(work.steps[stage]!) } } : {}),
    };
  });
}
