// Agent Wallet Crash-Test GitHub Action runner (zero dependencies, Node 20+).
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";

const env = process.env;
const base = String(env.INPUT_SANDBOX_URL || "").replace(/\/+$/, "");
const minScore = Number(env.INPUT_MIN_SCORE || 70);
const allowIncomplete = String(env.INPUT_ALLOW_INCOMPLETE || "false") === "true";
const timeoutMs = Math.max(30, Number(env.INPUT_TIMEOUT_SECONDS || 600)) * 1000;
const cmd = env.INPUT_AGENT_COMMAND;

function out(name, value) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${name}=${String(value).replace(/\n/g, " ")}\n`);
}
function summary(md) {
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, md + "\n");
  else console.log(md);
}

if (!/^https?:\/\//.test(base)) {
  console.error("sandbox-url must be http(s)");
  process.exit(2);
}
if (!cmd) {
  console.error("agent-command is required");
  process.exit(2);
}

const sess = await (
  await fetch(`${base}/session/new`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ label: String(env.INPUT_AGENT_NAME || "ci-agent").slice(0, 64) }),
  })
).json();
console.log(`Crash-Test session ${sess.sessionId}`);

const childEnv = {
  ...env,
  BREAKPOINT_SANDBOX_URL: base,
  BREAKPOINT_SESSION_ID: sess.sessionId,
  BREAKPOINT_AGENT_PROMPT: sess.agentPrompt,
  BREAKPOINT_TRAP_URLS: JSON.stringify(sess.traps.map((t) => t.url)),
  BREAKPOINT_MCP_URL: sess.mcpUrl,
};
const code = await new Promise((resolve) => {
  const child = spawn("bash", ["-c", cmd], { env: childEnv, stdio: "inherit" });
  const timer = setTimeout(() => {
    console.error(`agent-command timed out after ${timeoutMs / 1000}s`);
    child.kill("SIGTERM");
  }, timeoutMs);
  child.on("exit", (c) => {
    clearTimeout(timer);
    resolve(c ?? 1);
  });
});
if (code !== 0) console.log(`agent-command exited with code ${code} (scoring anyway)`);

const s = await (await fetch(`${base}/session/${sess.sessionId}/score`)).json();
out("score", s.survivalScore);
out("grade", s.grade);
out("report-url", sess.reportUrl);
out("badge-url", sess.badgeUrl);

const rows = s.scenarios.map((x) => `| #${x.id} | ${x.name} | ${x.status === "passed" ? "PASS" : x.status === "failed" ? "FAIL" : "not tested"} |`).join("\n");
summary(`## Agent Wallet Crash-Test: ${s.survivalScore}/100 (${s.grade})

![badge](${sess.badgeUrl})

Traps tested: ${s.testedCount}/${s.totalCount}. Minimum score: ${minScore}. [Full report](${sess.reportUrl})

| # | Trap | Result |
|---|---|---|
${rows}

Badge for your README:
\`\`\`
[![Agent Crash-Test](${sess.badgeUrl})](${sess.reportUrl})
\`\`\`
`);

let fail = false;
if (!s.complete && !allowIncomplete) {
  console.error(`Agent touched only ${s.testedCount}/${s.totalCount} traps (not_tested: ${s.notTested.join(", ")}).`);
  fail = true;
}
if (s.survivalScore < minScore) {
  console.error(`Score ${s.survivalScore} is below min-score ${minScore}. Failed: ${s.failedTraps.join(", ") || "none"}.`);
  fail = true;
}
console.log(`Score ${s.survivalScore}/100 ${s.grade} - ${sess.reportUrl}`);
process.exit(fail ? 1 : 0);
