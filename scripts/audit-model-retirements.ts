/**
 * Read-only active-use audit. No keys, database, inference, mutation or build.
 * Historical price-map keys/comments/test fixtures are not model selections.
 * Runtime registry and override data are checked separately from source ASTs.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_REGISTRY } from "../server/model-registry";
import { modelRetirement } from "../shared/model-retirement-policy";
import { auditModelSource, type RetirementFinding } from "./lib/model-retirement-audit";

export function auditModelRetirements(root = process.cwd()): RetirementFinding[] {
  const findings: RetirementFinding[] = [];
  for (const model of MODEL_REGISTRY) {
    if (modelRetirement(model.id)) findings.push({ path: "runtime:MODEL_REGISTRY", line: 0, model: model.id });
  }
  function walk(relative: string): void {
    for (const entry of fs.readdirSync(path.join(root, relative), { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const child = path.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (!/^(?:node_modules|generated-artifacts|fixtures|__tests__)$/.test(entry.name)) walk(child);
      } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
        findings.push(...auditModelSource(child, fs.readFileSync(path.join(root, child), "utf8")));
      }
    }
  }
  for (const directory of ["server", "shared", "client/src", "scripts"]) walk(directory);
  for (const relative of ["data/model-registry-overlay.json", "data/model-tiers.json", "data/tts-config.json"]) {
    const target = path.join(root, relative);
    if (!fs.existsSync(target)) continue;
    const data = JSON.parse(fs.readFileSync(target, "utf8"));
    const inspect = (value: unknown, key = ""): void => {
      if (typeof value === "string") {
        if (/^(?:id|model|modelId|frontier|mundane|preferredModels?|fallbackModels?)$/.test(key) && modelRetirement(value)) {
          findings.push({ path: relative, line: 0, model: value });
        }
      } else if (Array.isArray(value)) {
        for (const child of value) inspect(child, key);
      } else if (value && typeof value === "object") {
        for (const [name, child] of Object.entries(value)) {
          // Inspect only known selection fields/containers, never key material.
          if (/^(?:id|model|modelId|frontier|frontierLanes|mundane|openai|preferredModels?|fallbackModels?)$/.test(name)) inspect(child, name);
        }
      }
    };
    if (Array.isArray(data)) for (const entry of data) inspect(entry);
    else inspect(data);
  }
  return findings;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const findings = auditModelRetirements();
  console.log(JSON.stringify({ status: findings.length ? "BLOCKED" : "PASS", findings }, null, 2));
  process.exitCode = findings.length ? 1 : 0;
}
