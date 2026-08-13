#!/usr/bin/env node
// Search latency benchmark.
//
// Boots the server from the *current working directory*, replays a fixed query
// list against /api/search, and reports percentile latency as JSON.
//
//   node bench/search-bench.mjs
//   node bench/search-bench.mjs --max-p95 5 --json
//
// Locating server.mjs through process.cwd() rather than import.meta.url is
// deliberate: during a `git bisect run` this file is copied outside the
// repository so it survives checkouts of commits that predate it.
//
// Exit codes follow the `git bisect run` contract:
//   0   p95 is at or under --max-p95        (bisect: good)
//   1   p95 is over --max-p95               (bisect: bad)
//   125 this commit cannot be measured      (bisect: skip)
//
// Without --max-p95 the script only reports, and always exits 0.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";

const QUERIES = [
  "canvas tote",
  "insulated steel bottle",
  "merino socks",
  "walnut planter",
  "commuter backpack",
  "ceramic mug sage",
  "packable hoodie",
  "recycled journal",
];

function readFlag(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : process.argv[index + 1];
}

const CONFIG = {
  port: readFlag("--port") === null ? null : Number(readFlag("--port")),
  warmup: Number(readFlag("--warmup") ?? 40),
  requests: Number(readFlag("--requests") ?? 200),
  maxP95: readFlag("--max-p95") === null ? null : Number(readFlag("--max-p95")),
  json: process.argv.includes("--json"),
};

/** Exit 125 — this revision cannot be measured, so a bisect should skip it. */
function skip(reason) {
  process.stdout.write(`${JSON.stringify({ status: "skip", reason })}\n`);
  process.exit(125);
}

/** True when nothing is listening on the port (connection refused). */
function isPortFree(port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const settle = (free) => {
      socket.destroy();
      resolve(free);
    };
    socket.setTimeout(500);
    socket.once("connect", () => settle(false));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(true));
  });
}

/**
 * A port nothing is already listening on. Benchmarking is worthless if the
 * harness silently measures a leftover server from an earlier run instead of
 * the checkout under test, so an occupied port is a hard failure, not a
 * fallback.
 */
async function reserveApplicationPort() {
  if (CONFIG.port !== null) {
    if (await isPortFree(CONFIG.port)) return CONFIG.port;
    skip(`port ${CONFIG.port} is already in use — refusing to benchmark another process`);
  }
  for (let port = 4319; port < 4359; port += 1) {
    if (await isPortFree(port)) return port;
  }
  return skip("no free port in 4319-4358");
}

async function waitForReady(baseUrl, child) {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      return { ready: false, reason: `server exited with code ${child.exitCode} during startup` };
    }
    try {
      const response = await fetch(`${baseUrl}/api/search?q=canvas`);
      if (response.status === 404) {
        return { ready: false, reason: "/api/search does not exist at this revision" };
      }
      if (!response.ok) {
        return { ready: false, reason: `/api/search returned HTTP ${response.status}` };
      }
      await response.arrayBuffer();
      return { ready: true };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  return { ready: false, reason: "server did not become ready within 20s" };
}

function percentile(sorted, fraction) {
  const index = Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1);
  return Math.round(sorted[Math.max(0, index)] * 1000) / 1000;
}

async function main() {
  const repoDir = process.cwd();
  const serverPath = join(repoDir, "server.mjs");
  if (!existsSync(serverPath)) skip(`no server.mjs in ${repoDir}`);

  const port = await reserveApplicationPort();
  const child = spawn(process.execPath, [serverPath], {
    cwd: repoDir,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "ignore", "pipe"],
  });

  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    const ready = await waitForReady(baseUrl, child);
    if (!ready.ready) {
      skip(`${ready.reason}${stderr ? ` — ${stderr.trim().split("\n")[0]}` : ""}`);
    }

    const request = async (query) => {
      const response = await fetch(`${baseUrl}/api/search?q=${encodeURIComponent(query)}`);
      await response.arrayBuffer();
      if (!response.ok) skip(`/api/search returned HTTP ${response.status} mid-run`);
    };

    const samples = [];
    try {
      for (let i = 0; i < CONFIG.warmup; i += 1) {
        await request(QUERIES[i % QUERIES.length]);
      }
      for (let i = 0; i < CONFIG.requests; i += 1) {
        const start = performance.now();
        await request(QUERIES[i % QUERIES.length]);
        samples.push(performance.now() - start);
      }
    } catch (error) {
      skip(`request failed mid-run: ${error.message}`);
    }

    samples.sort((a, b) => a - b);
    const report = {
      status: "ok",
      port,
      requests: samples.length,
      p50Ms: percentile(samples, 0.5),
      p95Ms: percentile(samples, 0.95),
      p99Ms: percentile(samples, 0.99),
      maxMs: Math.round(samples[samples.length - 1] * 1000) / 1000,
      thresholdP95Ms: CONFIG.maxP95,
    };

    if (CONFIG.json) {
      process.stdout.write(`${JSON.stringify(report)}\n`);
    } else {
      process.stdout.write(
        `p50 ${report.p50Ms}ms  p95 ${report.p95Ms}ms  p99 ${report.p99Ms}ms  (${report.requests} requests)\n`,
      );
    }

    if (CONFIG.maxP95 !== null && report.p95Ms > CONFIG.maxP95) process.exit(1);
    process.exit(0);
  } finally {
    child.kill("SIGKILL");
  }
}

await main();
