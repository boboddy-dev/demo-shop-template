// Seeds the performance-regression work item this repo's `perf-bisect`
// pipeline is built to answer, using the typed API client.
//
//   npm run seed --prefix .boboddy/pipeline-builder
//
// Reads credentials from your Boboddy auth file (`boboddy auth login`) or
// BOBODDY_ACCESS_TOKEN, the project from .boboddy/boboddy.jsonc or
// BOBODDY_PROJECT_ID, and the server from BOBODDY_BASE_URL.
//
// Idempotent: it PUTs on a fixed platform key, so re-running updates the same
// work item rather than piling up duplicates.
//
// Why this file lives in scripts/ rather than beside the pipeline definitions:
// `boboddy pipelines push` imports every .ts file in the top level of
// pipeline-builder/ to collect definitions. A script with side effects would
// run on every push. The scan is not recursive, so a subdirectory is safe.

import { createBoboddyClient } from "@boboddy/sdk/client";
import { loadPushDefaults } from "@boboddy/sdk/defaults";

const PLATFORM_KEY = "demo-perf-search-p95";
const PIPELINE_KEY = "perf-bisect";

const TITLE = "Search p95 has blown up since last week's deploy";

const DESCRIPTION = `\
Support has had three complaints this week that the product search "hangs".

Our synthetic check on GET /api/search used to sit comfortably under a
millisecond at p95. It is now sitting around 90-100ms, and it is bad enough
that the search box feels broken on a slow connection.

Nothing obvious changed in infrastructure — same host, same Node version, same
catalog size. It looks like it came in with application code at some point over
the last week or so.

Known good: commit 69b74f7, which is where /api/search was first added. That
revision was fast when we shipped it.

What we need first is the commit that did it. We can decide whether to revert
or fix forward once we know what we are looking at.

Repro: the repo has a benchmark at bench/search-bench.mjs.
  node bench/search-bench.mjs --json`;

async function main(): Promise<void> {
  const defaults = await loadPushDefaults({ dir: import.meta.dirname });

  if (!defaults.accessToken) {
    throw new Error(
      "Not signed in. Run `boboddy auth login` first (or set BOBODDY_ACCESS_TOKEN).",
    );
  }
  if (!defaults.projectId) {
    throw new Error(
      "No project ID found. Run `boboddy init` to write .boboddy/boboddy.jsonc, " +
        "or set BOBODDY_PROJECT_ID.",
    );
  }

  const projectId = defaults.projectId;
  const client = createBoboddyClient(defaults.baseUrl);
  // The generated client does not bind headers to the instance — they go on
  // every call.
  const headers = { Authorization: `Bearer ${defaults.accessToken}` };
  const now = new Date().toISOString();

  const upserted = await client.workItems.upsertWorkItem({
    body: {
      projectId,
      platform: "custom",
      platformKey: PLATFORM_KEY,
      title: TITLE,
      description: DESCRIPTION,
      // `issueType: "performance"` is what routes this to the perf-bisect
      // pipeline — see default-pipeline-assignment.ts.
      fields: {
        issueType: "performance",
        endpoint: "GET /api/search",
        reportedP95Ms: 95,
        expectedP95Ms: 1,
      },
      sourceCreatedAt: now,
      sourceUpdatedAt: now,
    },
    headers,
  });

  if (upserted.error) {
    throw new Error(`upsertWorkItem failed: ${JSON.stringify(upserted.error)}`);
  }
  const workItem = upserted.data;
  if (!workItem) throw new Error("upsertWorkItem returned no data");

  console.log(`work item ${workItem.id} — ${workItem.title}`);

  // Start the pipeline explicitly rather than relying on the default pipeline
  // assignment to route it.
  //
  // The assignment file has a rule that sends issueType=performance here, and
  // that rule serializes correctly, but the server currently ignores the
  // matched rule's target: upsert-work-item.ts evaluates the policy, then
  // creates the execution against the assignment's DEFAULT pipeline id and
  // never reads the matched rule's params. Rules can therefore only `skip()`
  // today — an `assign(otherPipeline)` rule silently runs the default instead.
  const pipelines = await client.pipelineDefinitions.listPipelineDefinitions({
    path: { projectId },
    headers,
  });
  if (pipelines.error) {
    throw new Error(
      `listPipelineDefinitions failed: ${JSON.stringify(pipelines.error)}`,
    );
  }

  const perfBisect = (pipelines.data ?? []).find(
    (definition) => definition.key === PIPELINE_KEY && definition.status === "active",
  );
  if (!perfBisect) {
    console.log(
      `no active "${PIPELINE_KEY}" pipeline on the server.\n` +
        "  Run `boboddy pipelines push` from the repo root, then re-run this script.",
    );
    return;
  }

  const existing = await client.pipelineExecutions.listPipelineExecutions({
    query: {
      projectId,
      workItemId: workItem.id,
      pipelineId: perfBisect.id,
      sort: "newest",
      pageSize: 5,
    },
    headers,
  });
  if (existing.error) {
    throw new Error(
      `listPipelineExecutions failed: ${JSON.stringify(existing.error)}`,
    );
  }

  const alreadyRunning = existing.data?.items?.[0];
  if (alreadyRunning) {
    console.log(
      `  ${PIPELINE_KEY} execution ${alreadyRunning.id} already exists (${alreadyRunning.status})`,
    );
  } else {
    const started = await client.pipelineExecutions.createPipelineExecution({
      body: {
        projectId,
        workItemId: workItem.id,
        linearPipelineDefinitionId: perfBisect.id,
        inputJson: null,
      },
      headers,
    });
    if (started.error) {
      throw new Error(
        `createPipelineExecution failed: ${JSON.stringify(started.error)}`,
      );
    }
    console.log(`  ${PIPELINE_KEY} execution ${started.data?.id} queued`);
  }

  console.log(
    `\n${defaults.baseUrl}/projects/${projectId}/work-items/${workItem.id}\n` +
      "\nStart a worker to run it:  boboddy work",
  );
}

await main();
