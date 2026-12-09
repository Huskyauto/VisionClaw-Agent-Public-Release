import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import { SPARK_REPLIT_PROGRAMS, SPARK_REPLIT_WORKSPACE, SPARK_REPLIT_KNOWLEDGE } from "../shared/spark-replit-business-programs";
import { INCOME_OPPORTUNITIES } from "../client/src/data/income-opportunities";
import { getRevenueWorkspaceByProjectName } from "../server/lib/revenue-idea-catalog";

test("all five distinct programs are available in both existing opportunity surfaces", () => {
  const workspace = getRevenueWorkspaceByProjectName(SPARK_REPLIT_WORKSPACE.name);
  assert.ok(workspace, "the Business Opportunities folder must expose the working workspace");
  assert.equal(workspace.ownerOnly, true);
  assert.equal(workspace.ideas.length, 5);
  assert.equal(new Set(SPARK_REPLIT_PROGRAMS.map(p => p.slug)).size, 5);
  assert.equal(SPARK_REPLIT_KNOWLEDGE.length, 6);
  assert.ok(workspace.parentProjectTags.includes("business-opportunity"));
  for (const program of SPARK_REPLIT_PROGRAMS) {
    const item = INCOME_OPPORTUNITIES.find(p => p.slug === program.slug);
    assert.ok(item, program.slug);
    assert.equal(item.evidence, "Idea");
    assert.equal(item.actionPath, "/projects?workspace=spark-replit-income");
    const idea = workspace.ideas.find(p => p.slug === program.slug);
    assert.ok(idea);
    assert.equal(idea.briefPath, program.briefPath);
    assert.match(idea.starterPrompt, /explicit owner approval/);
    assert.match(idea.starterPrompt, /do not claim another agent has acted/i);
    assert.ok(existsSync(idea.briefPath), program.slug);
    const brief = readFileSync(idea.briefPath, "utf8");
    for (const heading of ["Offer", "Intake", "Acceptance", "Fulfillment", "Sales draft", "Cost", "Launch checklist"]) {
      assert.ok(brief.includes(`## ${heading}`), `${program.slug}: ${heading}`);
    }
    assert.match(brief, /hypothesis/i);
  }
});

test("knowledge refresh retains owner-only program references without new execution authority", () => {
  const source = readFileSync("scripts/agent-knowledge-refresh.ts", "utf8");
  assert.match(source, /return \[\.\.\.SPARK_REPLIT_KNOWLEDGE/);
  assert.match(source, /b\.title\.startsWith\("capability:spark_replit_business_"\) && tenantId !== ADMIN_TENANT_ID/);
  for (const row of SPARK_REPLIT_KNOWLEDGE) assert.match(row.content, /owner approval/);
  const projects = readFileSync("client/src/pages/projects.tsx", "utf8");
  assert.match(projects, /params\.get\("workspace"\) !== "spark-replit-income"/);
  assert.match(projects, /navigate\(`\/projects\?id=\$\{workspace\.id\}`, \{ replace: true \}\)/);
});
