import { defaultPipelineAssignment } from "@boboddy/sdk/definitions/pipelines";
import perfBisect from "./perf-bisect";
import triageAndPlan from "./triage-and-plan";

// This reserved file controls which pipeline starts automatically when a new
// work item arrives (created in the dashboard or ingested from GitHub/Jira).
// Rules run top to bottom; the first match wins, otherwise `default` applies.
export default defaultPipelineAssignment(({ workItem, assign, skip }) => ({
  default: assign(triageAndPlan),
  rules: [
    // Don't start a pipeline for items that arrive already resolved.
    workItem.field("status").eq("resolved").then(skip()),
    // "It got slower" is a measurement problem, not a triage problem — send it
    // straight to the benchmark rather than asking an agent to read code and
    // speculate about what looks expensive.
    workItem.field("issueType").eq("performance").then(assign(perfBisect)),
  ],
}));
