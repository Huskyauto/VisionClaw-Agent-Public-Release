import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { build, transformSync } from "esbuild";
import ts from "typescript";
import { withTenantContext, currentTenantId } from "../../server/lib/tenant-context";
import { protectedWorkflowFor, withProtectedWorkflowQuota } from "../../server/lib/protected-workflow-quota";

test("both real weekly subprocess hosts re-establish owner quota scope in a CJS bundle", async () => {
  for (const [backend, generic, cli] of [
    ["local", "build-bwb-video", "runBwbVideoCli"],
    ["github", "bwb-render-github", "runBwbGithubCli"],
  ]) {
    const output = await build({
      entryPoints: [`scripts/bwb-weekly-render-${backend}.ts`],
      bundle: true, write: false, platform: "node", format: "cjs", logLevel: "silent",
      plugins: [{ name: "deny-live-render", setup(builder) {
        builder.onLoad({ filter: new RegExp(`/${generic}\\.ts$`) }, () => ({
          loader: "ts", contents: `
            import { currentTenantId } from ${JSON.stringify(path.resolve("server/lib/tenant-context.ts"))};
            import { protectedWorkflowFor } from ${JSON.stringify(path.resolve("server/lib/protected-workflow-quota.ts"))};
            export async function ${cli}() {
              await Promise.resolve();
              console.log(JSON.stringify({ tenant:currentTenantId(), quota:protectedWorkflowFor(1) }));
            }`,
        }));
      } }],
    });
    const messages: string[] = [];
    vm.runInNewContext(output.outputFiles[0].text, {
      require: createRequire(import.meta.url), module: { exports: {} }, exports: {},
      console: { log: (text: string) => messages.push(text) },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(messages.map(text => JSON.parse(text)), [{ tenant: 1, quota: "bwb-weekly" }]);
  }
});

test("generic render entrypoints stay dormant on import and never grant exemption from environment flags", async () => {
  const runner = ts.createSourceFile("runner.ts", fs.readFileSync("scripts/lib/bwb-script-runner.ts", "utf8"), ts.ScriptTarget.Latest, true);
  const guard = runner.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === "isBwbScriptEntrypoint")!.getText(runner);
  for (const [file, cli] of [["build-bwb-video", "runBwbVideoCli"], ["bwb-render-github", "runBwbGithubCli"]]) {
    const source = ts.createSourceFile("entry.ts", fs.readFileSync(`scripts/${file}.ts`, "utf8"), ts.ScriptTarget.Latest, true);
    const fn = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === cli)!;
    const condition = source.statements.find(node => ts.isIfStatement(node) && node.expression.getText(source).includes("isBwbScriptEntrypoint"))!;
    const js = ts.transpileModule([guard, fn.getText(source), condition.getText(source)].join("\n").replaceAll("export function", "function"),
      { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
    for (const direct of [true, false]) {
      let runs = 0;
      const context = {
        path, console, pool: { end: async () => {} },
        main: async () => { runs++; assert.equal(protectedWorkflowFor(1), undefined); return 0; },
        process: { argv: ["node", direct ? `/fixture/${file}.cjs` : "/fixture/importer.cjs"],
          env: { BWB_RUN_AS_MAIN: "1", BWB_WEEKLY_FORCE: "1", QUOTA_EXEMPT: "1" }, exit: () => {} },
      };
      await withTenantContext({ tenantId: 1, source: "explicit" }, async () => {
        vm.runInNewContext(js, context);
        await new Promise(resolve => setImmediate(resolve));
      });
      assert.equal(runs, direct ? 1 : 0);
    }
  }
});

test("the actual Daily Insights CLI binds only its fixed owner workflow and rejects unknown opt-ins", async () => {
  const { code } = transformSync(fs.readFileSync("scripts/daily-ai-insights.ts", "utf8"),
    { loader: "ts", format: "cjs" });
  for (const flags of [["--smoke"], ["--scheduled"], ["--exempt=1"]]) {
    let runs = 0, exit = -1;
    vm.runInNewContext(code, {
      require(id: string) {
        if (id.endsWith("/tenant-context")) return { withTenantContext };
        if (id.endsWith("/protected-workflow-quota")) return { withProtectedWorkflowQuota };
        if (id.endsWith("/tenant-constants")) return { ADMIN_TENANT_ID: 1 };
        if (id.endsWith("/runner")) return { runReview: async () => {
          await Promise.resolve(); runs++;
          assert.equal(currentTenantId(), 1);
          assert.equal(protectedWorkflowFor(1), "daily-ai-insights");
          return { status: "fixture" };
        } };
        throw new Error("Unexpected dependency");
      },
      process: { argv: ["node", "daily-ai-insights.cjs", ...flags], exit: (code: number) => { exit = code; } },
      console: { log() {}, error() {} },
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(runs, flags[0] === "--exempt=1" ? 0 : 1);
    assert.equal(exit, flags[0] === "--exempt=1" ? 1 : 0);
    assert.equal(currentTenantId(), null);
    assert.equal(protectedWorkflowFor(1), undefined);
  }
});
