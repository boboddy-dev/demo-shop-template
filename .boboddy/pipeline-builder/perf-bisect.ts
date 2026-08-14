import { z } from "zod";
import { defineStep, Features } from "@boboddy/sdk/definitions/steps";
import { pipeline } from "@boboddy/sdk/definitions/pipelines";

// Performance regression bisect.
//
//   confirm-regression ──(confident && regressionPct >= threshold)──▶ bisect-regression ──▶ block
//            │                                                                │
//            ├──(confident && regressionPct < threshold)──▶ complete           └──▶ block (always)
//            └──(not confident)──────────────────────────▶ block
//
// Step 1 measures. Step 2 finds the commit. Neither fixes anything: the
// deliverable is a SHA a human can revert, which is verifiable in seconds and
// is the part of this job that costs an engineer half a day.
//
// The "not reproducible" path completing is deliberate. Most perf tickets are
// noise, and closing them with two measurements attached is a real outcome.
//
// Nothing here is specific to this repo's /api/search — the endpoint, the
// baseline, and the benchmark all come from the work item. The demo scenario
// happens to be search; the pipeline is not.

/** Below this, it isn't worth an engineer's afternoon. */
const REGRESSION_THRESHOLD_PCT = 10;

export const confirmRegression = defineStep({
  key: "confirm-perf-regression",
  name: "Confirm Performance Regression",
  description:
    "Reproduce a reported latency regression with a repeatable benchmark, against a known-good baseline commit.",
  status: "active",
  executionMode: "workspace",

  agentPrompt: ({ input }) => `
Confirm — or refute — the latency regression described in this work item, by
measuring it. You are not fixing anything and you are not reading code looking
for something that "looks slow". Produce two numbers a human can trust.

A regression counts as confirmed at ${input.regressionThresholdPct}% or more
above baseline p95.

## 1. Work out what to measure

From the work item, identify:

- The endpoint or operation that got slower. Write it in \`endpointPath\`.
- Any baseline the report names — a release, a tag, a date, "last Tuesday".

If the report does not name an endpoint you can actually hit, stop and emit a
\`feedback_request\` notification saying exactly what you could not determine.
Do not guess an endpoint; a benchmark of the wrong route is worse than no
benchmark, because it looks like an answer.

## 2. Get a benchmark harness

Look for one first — a \`bench/\` directory, a \`bench\` script in
package.json, an existing load test. Reuse it if it exists.

If you must write one, it has to satisfy all of the following, because the next
step hands it to \`git bisect run\`:

- Boots the app from the CURRENT WORKING DIRECTORY, not from a path derived
  from the script's own location. The script will be copied outside the repo.
- Fails loudly if its port is already in use. This is not a nicety. A leftover
  server from an earlier run will answer on that port and you will measure the
  wrong process and get a confident, wrong answer.
- Warms up before it measures.
- Reports p50/p95/p99 as JSON.
- Exits 0 when p95 is at or under a \`--max-p95 <ms>\` argument, 1 when over,
  and 125 when this revision cannot be measured at all (endpoint absent, build
  broken, server won't boot). Those are the exit codes \`git bisect run\`
  interprets as good / bad / skip.

Commit the harness. The next step runs in a fresh checkout of your work branch.

## 3. Establish the baseline

Find a commit that predates the regression and where the endpoint exists and
is fast. Use whatever the report gives you (a tag, a release, a date via
\`git log --before\`). Verify it by benchmarking it — a "baseline" you did not
measure is a guess. Record the resolved SHA in \`baselineRef\`.

If every commit you try is already slow, the regression is older than the
report claims. Say so in \`measurementNotes\` and score \`confidence\` low.

## 4. Measure the noise floor before you measure the regression

Benchmark the SAME commit at least twice and record the spread between runs as
\`noiseFloorPct\`. A shared machine can easily move p95 by 20%. Without this
number you cannot tell a regression from a busy CPU, and neither can the human
reading your result.

Then benchmark baseline and HEAD, at least twice each, and take the median p95
of the runs — not the best, not the mean.

## 5. Report

- \`p95BaselineMs\`, \`p95CurrentMs\`: median p95 across runs.
- \`regressionPct\`: (current - baseline) / baseline * 100. Negative if it got
  faster.
- \`noiseFloorPct\`: run-to-run spread on the same commit, from step 4.
- \`suggestedThresholdP95Ms\`: the p95 cutoff the bisect should use to classify
  a commit as good or bad. Put it between the two measurements — the geometric
  mean of \`p95BaselineMs\` and \`p95CurrentMs\` is a good default. It must be
  comfortably clear of both, or the bisect will chase noise.
- \`benchmarkCommand\`: the exact command, including flags, that produced these
  numbers. The next step reuses it verbatim.
- \`confidence\`: 0 = these numbers could be noise or the wrong endpoint,
  1 = the gap dwarfs the noise floor and reproduces on every run.

  Score this honestly and score it LOW when \`regressionPct\` is not several
  times \`noiseFloorPct\`. The advancement rules can compare each of these
  numbers to a constant but cannot compare them to EACH OTHER, so your
  confidence is the only place that judgement can live. A low score parks this
  for a human, which is the correct outcome for an ambiguous measurement.
- \`setupNotes\`: anything you had to install, seed, or start to make the
  benchmark run — the next step needs to do the same thing.
`,

  // Supplied by the pipeline-level binding below, so it is optional here and
  // must NOT be re-mapped in the pipeline's step mapper.
  additionalInput: z.object({
    regressionThresholdPct: z.number().nullable().optional(),
  }),

  result: z.object({
    endpointPath: z.string(),
    benchmarkCommand: z.string(),
    baselineRef: z.string(),
    p95BaselineMs: z.number(),
    p95CurrentMs: z.number(),
    regressionPct: z.number(),
    noiseFloorPct: z.number(),
    suggestedThresholdP95Ms: z.number(),
    confidence: z.number().min(0).max(1),
    measurementNotes: z.string(),
    setupNotes: z.string(),
  }),

  signals: [
    { sourcePath: "endpointPath" },
    { sourcePath: "benchmarkCommand" },
    { sourcePath: "baselineRef" },
    { sourcePath: "p95BaselineMs" },
    { sourcePath: "p95CurrentMs" },
    { sourcePath: "regressionPct" },
    { sourcePath: "noiseFloorPct" },
    { sourcePath: "suggestedThresholdP95Ms" },
    { sourcePath: "confidence" },
    { sourcePath: "measurementNotes" },
    { sourcePath: "setupNotes" },
  ],

  features: [Features.notifications()],
});

export const bisectRegression = defineStep({
  key: "bisect-perf-regression",
  name: "Bisect Performance Regression",
  description:
    "Binary-search the history between the known-good baseline and HEAD for the commit that introduced the regression.",
  status: "active",
  executionMode: "workspace",

  agentPrompt: ({ input }) => `
A previous step confirmed a real regression on ${input.endpointPath} and left
you a benchmark. Find the commit that introduced it.

Confirmed measurements:
- baseline ${input.baselineRef}: p95 ${input.p95BaselineMs}ms
- HEAD: p95 ${input.p95CurrentMs}ms
- benchmark: \`${input.benchmarkCommand}\`
- good/bad cutoff to use: p95 ${input.suggestedThresholdP95Ms}ms
- setup the last step needed: ${input.setupNotes}

## Copy the harness out of the repository FIRST

\`\`\`sh
cp <harness> /tmp/perf-bench.mjs
\`\`\`

This is the single most common way to waste an hour here. \`git bisect\`
checks out old commits. The harness does not exist at those commits, so a
bisect that invokes the in-tree path fails on every revision that predates it
and gives you nothing. Run the copy, and pass its absolute path.

## Bisect

\`\`\`sh
git bisect start <bad> <good>
git bisect run node /tmp/perf-bench.mjs --json --max-p95 ${input.suggestedThresholdP95Ms}
\`\`\`

- \`<bad>\` is HEAD, \`<good>\` is ${input.baselineRef}.
- Let \`git bisect run\` drive it. Do not hand-check commits unless the
  automated run breaks down — it is deterministic and you are not.
- Commits the harness cannot measure must exit 125 so bisect skips them rather
  than scoring them. If you find yourself marking commits good or bad by hand
  to work around a crash, fix the harness instead.
- Re-run \`git bisect reset\` when you are done, before anything else. Leaving
  the repo in a detached bisect state breaks every later step and confuses the
  human who opens this branch.

## Verify before you report

A bisect result is a hypothesis until you test it. Do one of these:

1. Revert the culprit's diff on top of HEAD and benchmark again. If p95 returns
   to roughly baseline, set \`verifiedByRevert\` to true and record the number
   in \`revertedP95Ms\`.
2. If the revert does not apply cleanly, benchmark the culprit and its direct
   parent back to back. Both numbers go in \`p95AtCulpritMs\` and
   \`p95BeforeCulpritMs\`.

Then read the culprit's diff and explain the mechanism in one paragraph. "This
commit is slow" is not an explanation. Name the operation that became more
expensive and say why — an index replaced by a scan, work moved inside a loop,
a cache that stopped being hit, a call that became synchronous.

## Do not fix it

This step ends the pipeline. A human decides whether to revert, forward-fix, or
accept the cost, and that decision needs context you do not have. Put your
recommendation in \`suggestedFix\` and stop.

## Report

- \`culpritCommit\`: full SHA. \`culpritSubject\`, \`culpritAuthor\`,
  \`culpritDate\`: from \`git show -s\`.
- \`p95BeforeCulpritMs\` / \`p95AtCulpritMs\`: the measurements either side.
- \`deltaPctAtCulprit\`: the jump attributable to this one commit.
- \`bisectSteps\`: how many revisions were tested. \`skippedCommits\`: any that
  exited 125, with the reason in \`explanation\`.
- \`verifiedByRevert\`: true ONLY if you reverted it and re-measured.
- \`confidence\`: 0 = the bisect was noisy or several commits looked similar,
  1 = one commit moved p95 across the threshold and reverting it moved it back.
- \`explanation\`: the mechanism. \`suggestedFix\`: what you would do, and what
  it would cost.
`,

  additionalInput: z.object({
    endpointPath: z.string(),
    benchmarkCommand: z.string(),
    baselineRef: z.string(),
    p95BaselineMs: z.number(),
    p95CurrentMs: z.number(),
    suggestedThresholdP95Ms: z.number(),
    setupNotes: z.string(),
  }),

  result: z.object({
    culpritCommit: z.string(),
    culpritSubject: z.string(),
    culpritAuthor: z.string(),
    culpritDate: z.string(),
    p95BeforeCulpritMs: z.number(),
    p95AtCulpritMs: z.number(),
    deltaPctAtCulprit: z.number(),
    bisectSteps: z.number(),
    skippedCommits: z.array(z.string()),
    verifiedByRevert: z.boolean(),
    revertedP95Ms: z.number().nullable(),
    confidence: z.number().min(0).max(1),
    explanation: z.string(),
    suggestedFix: z.string(),
  }),

  signals: [
    { sourcePath: "culpritCommit" },
    { sourcePath: "culpritSubject" },
    { sourcePath: "deltaPctAtCulprit" },
    { sourcePath: "bisectSteps" },
    { sourcePath: "verifiedByRevert" },
    { sourcePath: "confidence" },
    { sourcePath: "explanation" },
    { sourcePath: "suggestedFix" },
  ],

  features: [Features.notifications()],
});

export default pipeline({
  key: "perf-bisect",
  name: "Performance Regression Bisect",
  description:
    "Confirm a reported latency regression with a benchmark, then bisect history for the commit that introduced it. No fix — hands a verified SHA to a human.",
  status: "active",
  additionalPipelineInput: {
    schema: z.object({ regressionThresholdPct: z.number().nullable() }),
    bindings: ({ literal }) => ({
      regressionThresholdPct: literal(REGRESSION_THRESHOLD_PCT),
    }),
  },
})
  // `regressionThresholdPct` arrives from the pipeline-level binding above, so
  // the mapper is empty. Mapping it here would replace that binding with one
  // that reads the execution's input JSON, which is null.
  .step(confirmRegression, () => ({}))
  .advance(({ stepSignals, all }) => ({
    // Anything that doesn't match a rule below is an unclear measurement, and
    // an unclear measurement is a human's problem, not a bisect's.
    default: "block",
    rules: [
      // A confident, material regression: go find the commit.
      all(
        stepSignals.confidence.gte(0.7),
        stepSignals.regressionPct.gte(REGRESSION_THRESHOLD_PCT),
      ).then("continue"),
      // Confidently measured, and it just isn't there. Closing this with two
      // benchmark numbers attached is the deliverable.
      all(
        stepSignals.confidence.gte(0.7),
        stepSignals.regressionPct.lt(REGRESSION_THRESHOLD_PCT),
      ).then("complete"),
    ],
  }))
  .step(bisectRegression, ({ signal }) => ({
    endpointPath: signal(confirmRegression, "endpointPath"),
    benchmarkCommand: signal(confirmRegression, "benchmarkCommand"),
    baselineRef: signal(confirmRegression, "baselineRef"),
    p95BaselineMs: signal(confirmRegression, "p95BaselineMs"),
    p95CurrentMs: signal(confirmRegression, "p95CurrentMs"),
    suggestedThresholdP95Ms: signal(confirmRegression, "suggestedThresholdP95Ms"),
    setupNotes: signal(confirmRegression, "setupNotes"),
  }))
  // Always block. The output is a SHA plus an explanation; the revert-or-
  // forward-fix call is the human's.
  .advance(() => ({ default: "block" }))
  .build();
