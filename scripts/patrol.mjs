#!/usr/bin/env node
// Night Shift Repo Crew patrol: deterministic checks plus optional model summary.
// Usage: node scripts/patrol.mjs [--no-model] [--resume]

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const RUNS_DIR = join(ROOT, "runs");
const STATE_PATH = join(RUNS_DIR, "state.json");
const LATEST_PATH = join(RUNS_DIR, "latest.md");
const ISSUES_DIR = join(ROOT, "issues");
const MODEL_BASE_URL = (process.env.MODEL_BASE_URL || "http://127.0.0.1:8000/v1").replace(/\/+$/, "");
const MODEL_NAME = process.env.MODEL_NAME || "deepseek-v4.1-flash";
const MODEL_API_KEY = process.env.OPENAI_API_KEY || "dummy-local-proxy";
const parsedTimeout = Number(process.env.MODEL_TIMEOUT_MS || 20000);
const MODEL_TIMEOUT_MS = Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : 20000;

const cliFlags = new Set(process.argv.slice(2));
const NO_MODEL = cliFlags.has("--no-model");
const RESUME = cliFlags.has("--resume");

const SOURCE_EXTENSIONS = new Set([
  ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx",
  ".sh", ".bash", ".py", ".go", ".rs", ".rb", ".java", ".kt",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".swift", ".sql",
  ".css", ".html",
]);
const SKIP_DIRS = new Set([
  ".git", ".omega", ".tirion", ".agents", "node_modules", "runs", "reports",
  "dist", "build", "coverage", ".next", ".cache",
]);

// Built from pieces so this scanner does not flag its own source file.
const MARKER_RE = new RegExp(
  `\\b(${["TO" + "DO", "FIX" + "ME", "HA" + "CK"].join("|")})\\b`,
);

function utcNow() {
  return new Date().toISOString();
}

function ensureDir(path) {
  mkdirSync(path, { recursive: true });
}

function runCommand(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, encoding: "utf8" });
  return {
    status: result.status,
    stdout: result.stdout || "",
    stderr: result.stderr || "",
    error: result.error,
  };
}

function toPosix(path) {
  return path.split(sep).join("/");
}

function isFinished(step) {
  return Boolean(step) && (step.status === "done" || step.status === "skipped");
}

function isStateComplete(state) {
  return STEPS.every(([name]) => isFinished(state.steps[name]));
}

function completedStepCount(state) {
  return STEPS.filter(([name]) => isFinished(state.steps[name])).length;
}

function newState() {
  return {
    patrolId: `patrol-${Date.now().toString(36)}-${randomUUID().slice(0, 8)}`,
    startedAt: utcNow(),
    steps: {},
  };
}

function loadSavedState() {
  if (!existsSync(STATE_PATH)) return null;
  try {
    const parsed = JSON.parse(readFileSync(STATE_PATH, "utf8"));
    if (!parsed || typeof parsed !== "object" || typeof parsed.patrolId !== "string" ||
        typeof parsed.startedAt !== "string" || !parsed.steps || typeof parsed.steps !== "object") {
      console.warn("[patrol] ignoring malformed checkpoint state");
      return null;
    }
    return { patrolId: parsed.patrolId, startedAt: parsed.startedAt, steps: parsed.steps };
  } catch (error) {
    console.warn(`[patrol] ignoring unreadable checkpoint state: ${error.message}`);
    return null;
  }
}

function writeCheckpoint(state) {
  ensureDir(RUNS_DIR);
  const payload = {
    patrolId: state.patrolId,
    startedAt: state.startedAt,
    steps: state.steps,
  };
  const tmpPath = `${STATE_PATH}.tmp-${process.pid}`;
  writeFileSync(tmpPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  renameSync(tmpPath, STATE_PATH);
}

function stepGit() {
  const inside = runCommand("git", ["rev-parse", "--is-inside-work-tree"]);
  if (inside.error || inside.status !== 0 || inside.stdout.trim() !== "true") {
    return {
      status: "done",
      result: {
        isRepo: false,
        branch: null,
        dirtyFiles: 0,
        lastCommit: null,
        note: "not a git repository",
      },
    };
  }

  const branchResult = runCommand("git", ["rev-parse", "--abbrev-ref", "HEAD"]);
  const statusResult = runCommand("git", ["status", "--porcelain"]);
  const logResult = runCommand("git", ["log", "-1", "--format=%h %s (%cI)"]);

  const branch = branchResult.status === 0 && branchResult.stdout.trim()
    ? branchResult.stdout.trim()
    : null;
  const dirtyFiles = statusResult.status === 0
    ? statusResult.stdout.split(/\r?\n/).filter((line) => line.trim().length > 0).length
    : 0;
  const lastCommit = logResult.status === 0 && logResult.stdout.trim()
    ? logResult.stdout.trim()
    : null;

  return { status: "done", result: { isRepo: true, branch, dirtyFiles, lastCommit } };
}

function walkSourceFiles(dir, out = []) {
  let entries = [];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walkSourceFiles(fullPath, out);
    } else if (entry.isFile()) {
      if (SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        out.push(fullPath);
      }
    }
  }
  return out;
}

function stepTodos() {
  const files = walkSourceFiles(ROOT);
  const items = [];
  for (const filePath of files) {
    let content = "";
    try {
      content = readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    if (!MARKER_RE.test(content)) continue;
    const relPath = toPosix(relative(ROOT, filePath));
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const match = lines[index].match(MARKER_RE);
      if (!match) continue;
      items.push({
        file: relPath,
        line: index + 1,
        kind: match[1],
        text: lines[index].trim().slice(0, 200),
        age: "unknown",
      });
    }
  }
  return {
    status: "done",
    result: {
      count: items.length,
      byAge: { unknown: items.length },
      items,
    },
  };
}

function stripFencedCode(markdown) {
  return markdown.replace(/```[\s\S]*?```/g, "").replace(/~~~[\s\S]*?~~~/g, "");
}

function isExternalTarget(target) {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(target);
}

function normalizeTarget(rawTarget) {
  let target = rawTarget.trim();
  if (!target) return null;
  if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
  if (isExternalTarget(target)) return null;
  const withoutFragment = target.split("#")[0].split("?")[0];
  if (!withoutFragment) return null;
  try {
    return decodeURIComponent(withoutFragment);
  } catch {
    return withoutFragment;
  }
}

function looksLikeInlinePath(rawToken) {
  const token = rawToken.trim().replace(/^[('"]+|[)'",.;:]+$/g, "");
  if (!token) return null;
  if (/[<>*?{}|$]/.test(token)) return null; // placeholders, globs, shell expansions
  if (/\s/.test(token) || token.includes(":") || token.startsWith("-") || token.startsWith("/")) {
    return null;
  }
  if (isExternalTarget(token)) return null;
  const extension = extname(token).toLowerCase();
  const hasPath = token.includes("/");
  const hasExtension = Boolean(extension) && /^\.[a-z0-9]+$/i.test(extension);
  if (!hasPath && !hasExtension) return null;
  return token;
}

function checkReadmeTarget(rawTarget, kind) {
  const normalized = normalizeTarget(rawTarget);
  if (!normalized) return null;
  const resolved = normalized.startsWith("/")
    ? resolve(ROOT, `.${normalized}`)
    : resolve(ROOT, normalized);
  return {
    kind,
    target: normalized,
    exists: existsSync(resolved),
  };
}

function stepDocsDrift() {
  const readmePath = join(ROOT, "README.md");
  if (!existsSync(readmePath)) {
    return {
      status: "done",
      result: {
        ok: false,
        linksChecked: 0,
        filesChecked: 0,
        broken: [{ type: "file", target: "README.md", reason: "missing" }],
      },
    };
  }

  const raw = readFileSync(readmePath, "utf8");
  const content = stripFencedCode(raw);
  const checks = new Map();

  const markdownLinkRe = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  let match;
  while ((match = markdownLinkRe.exec(content)) !== null) {
    const check = checkReadmeTarget(match[1], "link");
    if (check) checks.set(`link:${check.target}`, check);
  }

  const inlineCodeRe = /`([^`\n]+)`/g;
  while ((match = inlineCodeRe.exec(content)) !== null) {
    const candidate = looksLikeInlinePath(match[1]);
    if (!candidate) continue;
    const check = checkReadmeTarget(candidate, "file");
    if (check) checks.set(`file:${check.target}`, check);
  }

  const broken = [];
  let linksChecked = 0;
  let filesChecked = 0;
  for (const check of checks.values()) {
    if (check.kind === "link") linksChecked += 1;
    else filesChecked += 1;
    if (!check.exists) {
      broken.push({
        type: check.kind === "link" ? "link" : "file",
        target: check.target,
        reason: "referenced path does not exist",
      });
    }
  }
  broken.sort((a, b) => a.target.localeCompare(b.target));

  return {
    status: "done",
    result: {
      ok: broken.length === 0,
      linksChecked,
      filesChecked,
      broken,
    },
  };
}

const ISSUE_SEED_CONTENT = `# Example issue: review README quickstart wording

Labels: triage, docs

This starter issue was seeded by the patrol because the issues directory was missing.
Replace or delete it as real issue notes are added.
`;

function parseIssueFile(relPath) {
  const raw = readFileSync(join(ROOT, relPath), "utf8");
  const lines = raw.split(/\r?\n/);
  let title = null;
  let labelsLine = null;
  for (const line of lines) {
    const heading = line.match(/^#\s+(.+?)\s*#*\s*$/);
    if (heading && !title) title = heading[1].trim();
    const labels = line.match(/^\s*(?:labels?|tags?)\s*:\s*(.+)$/i);
    if (labels && labelsLine === null) labelsLine = labels[1].trim();
  }
  if (!title) {
    title = lines.find((line) => line.trim().length > 0)?.trim() || basename(relPath);
  }
  const labels = labelsLine
    ? labelsLine
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((label) => label.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean)
    : [];
  return {
    file: relPath,
    title,
    labels,
    labelsLine: labelsLine || null,
  };
}

function stepIssues() {
  if (!existsSync(ISSUES_DIR)) {
    ensureDir(ISSUES_DIR);
    const seedRel = "issues/001-example.md";
    writeFileSync(join(ROOT, seedRel), ISSUE_SEED_CONTENT, "utf8");
    return {
      status: "done",
      result: {
        seeded: true,
        seedFile: seedRel,
        count: 0,
        items: [],
      },
    };
  }

  const entries = readdirSync(ISSUES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const items = entries.map((name) => parseIssueFile(`issues/${name}`));
  return {
    status: "done",
    result: {
      seeded: false,
      count: items.length,
      items,
    },
  };
}

function findingsFromState(state) {
  return {
    git: state.steps.git?.result ?? null,
    todos: state.steps.todos?.result ?? null,
    docsDrift: state.steps["docs-drift"]?.result ?? null,
    issues: state.steps.issues?.result ?? null,
  };
}

function compactFindings(findings) {
  return {
    git: findings.git,
    todos: findings.todos
      ? {
        count: findings.todos.count,
        byAge: findings.todos.byAge,
        items: (findings.todos.items || []).slice(0, 20),
      }
      : null,
    docsDrift: findings.docsDrift,
    issues: findings.issues
      ? {
        count: findings.issues.count,
        seeded: findings.issues.seeded,
        items: findings.issues.items || [],
      }
      : null,
  };
}

async function stepModelSummary(state) {
  if (NO_MODEL) {
    return {
      status: "skipped",
      result: { skipped: true, reason: "disabled by --no-model" },
    };
  }

  const findings = compactFindings(findingsFromState(state));
  try {
    const response = await fetch(`${MODEL_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${MODEL_API_KEY}`,
      },
      body: JSON.stringify({
        model: MODEL_NAME,
        messages: [
          {
            role: "system",
            content: "You summarize overnight repository patrol findings in at most 120 words. Be factual, cite counts from the data, and do not invent fixes or actions.",
          },
          {
            role: "user",
            content: `Summarize these patrol findings:\n${JSON.stringify(findings)}`,
          },
        ],
        max_tokens: 300,
        temperature: 0.2,
      }),
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = await response.json();
    let content = data?.choices?.[0]?.message?.content;
    if (Array.isArray(content)) {
      content = content.map((part) => part?.text ?? "").join("");
    }
    const text = String(content || "").trim().replace(/\s+/g, " ");
    if (!text) throw new Error("empty model response");

    const words = text.split(/\s+/).slice(0, 120);
    return {
      status: "done",
      result: {
        model: MODEL_NAME,
        summary: words.join(" "),
        wordCount: words.length,
      },
    };
  } catch (error) {
    return {
      status: "skipped",
      result: {
        skipped: true,
        reason: `model unreachable: ${error?.message || String(error)}`,
      },
    };
  }
}

const STEPS = [
  ["git", stepGit],
  ["todos", stepTodos],
  ["docs-drift", stepDocsDrift],
  ["issues", stepIssues],
  ["model-summary", stepModelSummary],
];

function fallbackSummary(findings) {
  const git = findings.git;
  const gitText = git?.isRepo
    ? `branch ${git.branch ?? "unknown"}, ${git.dirtyFiles ?? 0} dirty file(s)`
    : "not a git repository";
  const markerCount = findings.todos?.count ?? 0;
  const brokenCount = findings.docsDrift?.broken?.length ?? 0;
  const issueCount = findings.issues?.count ?? 0;
  return `Deterministic summary: ${gitText}; ${markerCount} source marker(s), ${brokenCount} broken README reference(s), ${issueCount} issue(s) to triage.`;
}

function buildRecord(state, findings) {
  const modelStep = state.steps["model-summary"];
  const modelResult = modelStep?.result ?? {};
  const modelDone = modelStep?.status === "done" && typeof modelResult.summary === "string";
  const record = {
    timestamp: utcNow(),
    startedAt: state.startedAt,
    patrolId: state.patrolId,
    findings,
    summary: modelDone ? modelResult.summary : fallbackSummary(findings),
    modelStatus: modelDone ? "done" : "skipped",
  };
  if (!modelDone && modelResult.reason) {
    record.modelSkipReason = modelResult.reason;
  }
  return record;
}

function appendPatrolLog(record) {
  ensureDir(RUNS_DIR);
  const logPath = join(RUNS_DIR, `${record.timestamp.slice(0, 10)}.jsonl`);
  let existing = "";
  if (existsSync(logPath)) {
    existing = readFileSync(logPath, "utf8");
    const alreadyLogged = existing
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .some((line) => {
        try {
          return JSON.parse(line).patrolId === record.patrolId;
        } catch {
          return false;
        }
      });
    if (alreadyLogged) return logPath;
  }
  const prefix = existing && !existing.endsWith("\n") ? "\n" : "";
  appendFileSync(logPath, `${prefix}${JSON.stringify(record)}\n`, "utf8");
  return logPath;
}

function writeLatest(state, record) {
  ensureDir(RUNS_DIR);
  const findings = record.findings;
  const lines = [];
  lines.push(`# Night Shift Patrol - ${record.timestamp}`);
  lines.push("");
  lines.push(`- Patrol ID: ${state.patrolId}`);
  lines.push(`- Started: ${state.startedAt}`);
  lines.push(`- Finished: ${record.timestamp}`);
  lines.push(`- Model summary: ${record.modelStatus}${record.modelSkipReason ? ` (${record.modelSkipReason})` : ""}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(record.summary);
  lines.push("");
  lines.push("## Checkpoint steps");
  lines.push("");
  for (const [name] of STEPS) {
    const step = state.steps[name];
    if (step) lines.push(`- ${name}: ${step.status} at ${step.at}`);
  }
  lines.push("");
  lines.push("## Git");
  lines.push("");
  if (findings.git?.isRepo) {
    lines.push(`- Branch: ${findings.git.branch ?? "(unknown)"}`);
    lines.push(`- Dirty files: ${findings.git.dirtyFiles}`);
    lines.push(`- Last commit: ${findings.git.lastCommit ?? "(none)"}`);
  } else {
    lines.push("- Not a git repository (handled gracefully).");
  }
  lines.push("");
  lines.push("## Source markers");
  lines.push("");
  const todoItems = findings.todos?.items || [];
  if (todoItems.length === 0) {
    lines.push("- None found.");
  } else {
    lines.push(`- Count: ${findings.todos.count} (age unknown: ${findings.todos.byAge?.unknown ?? todoItems.length})`);
    for (const item of todoItems) {
      lines.push(`- ${item.file}:${item.line} [${item.kind}] ${item.text}`);
    }
  }
  lines.push("");
  lines.push("## Docs drift");
  lines.push("");
  const broken = findings.docsDrift?.broken || [];
  lines.push(`- README relative links checked: ${findings.docsDrift?.linksChecked ?? 0}`);
  lines.push(`- README referenced files checked: ${findings.docsDrift?.filesChecked ?? 0}`);
  if (broken.length === 0) {
    lines.push("- No broken README references found.");
  } else {
    for (const item of broken) {
      lines.push(`- Broken ${item.type}: ${item.target} (${item.reason})`);
    }
  }
  lines.push("");
  lines.push("## Issues");
  lines.push("");
  if (findings.issues?.seeded) {
    lines.push(`- Seeded ${findings.issues.seedFile}; no issues triaged yet.`);
  } else if ((findings.issues?.items || []).length === 0) {
    lines.push("- No issues to triage.");
  } else {
    for (const issue of findings.issues.items) {
      lines.push(`- ${issue.file}: ${issue.title} (labels: ${issue.labels.length ? issue.labels.join(", ") : "none"})`);
    }
  }
  lines.push("");
  writeFileSync(LATEST_PATH, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  ensureDir(RUNS_DIR);

  let state = RESUME ? loadSavedState() : null;
  if (RESUME) {
    if (!state) {
      console.log("[patrol] resume requested but no checkpoint exists; starting a new patrol");
    } else if (isStateComplete(state)) {
      console.log(`[patrol] previous patrol ${state.patrolId} is complete; starting a new patrol`);
      state = null;
    } else {
      console.log(`[patrol] resuming ${state.patrolId} with ${completedStepCount(state)}/${STEPS.length} step(s) complete`);
    }
  }
  if (!state) state = newState();
  writeCheckpoint(state);
  console.log(`[patrol] ${state.patrolId} started at ${state.startedAt}`);

  for (const [name, step] of STEPS) {
    const existing = state.steps[name];
    if (isFinished(existing)) {
      console.log(`[patrol] ${name}: skipped (${existing.status} in checkpoint)`);
      continue;
    }
    try {
      const outcome = await step(state);
      state.steps[name] = {
        status: outcome.status,
        at: utcNow(),
        result: outcome.result,
      };
      writeCheckpoint(state);
      console.log(`[patrol] ${name}: ${outcome.status}`);
    } catch (error) {
      state.steps[name] = {
        status: "failed",
        at: utcNow(),
        result: { error: error?.message || String(error) },
      };
      writeCheckpoint(state);
      console.error(`[patrol] ${name}: failed: ${error?.message || error}`);
      throw error;
    }
  }

  const findings = findingsFromState(state);
  const record = buildRecord(state, findings);
  const logPath = appendPatrolLog(record);
  writeLatest(state, record);
  console.log(`[patrol] summary: ${record.summary}`);
  console.log(`[patrol] wrote ${toPosix(relative(ROOT, logPath))} and runs/latest.md`);
}

main().catch((error) => {
  console.error(`[patrol] crashed: ${error?.stack || error}`);
  process.exitCode = 1;
});
