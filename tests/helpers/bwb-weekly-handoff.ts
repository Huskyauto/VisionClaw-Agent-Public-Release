import fs from "node:fs";
import vm from "node:vm";
import ts from "typescript";
import { FISH_VOICE_BOB_DIRECT } from "../../server/lib/fish-voice-ids";

/** Execute the real builder's backend selection and spawn closure, replacing
 * only the OS boundary. This catches renamed hosts losing DELIVER or identity. */
export async function weeklyRenderHandoff(useGithub: boolean, env: Record<string, string>) {
  const source = ts.createSourceFile("weekly.ts", fs.readFileSync("scripts/build-bwb-weekly.ts", "utf8"), ts.ScriptTarget.Latest, true);
  let selection: ts.VariableStatement | undefined, spawn: ts.VariableStatement | undefined;
  function visit(node: ts.Node) {
    if (ts.isVariableStatement(node)) for (const declaration of node.declarationList.declarations) {
      const name = declaration.name.getText(source);
      if (/^render(?:Script|Backend)$/.test(name)) selection = node;
      if (name === "runRender") spawn = node;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (!selection || !spawn) throw new Error("Real weekly handoff could not be located");
  const name = selection.declarationList.declarations[0].name.getText(source);
  const js = ts.transpileModule(`${selection.getText(source)}\n${spawn.getText(source)}\nrunRender(${name});`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  let captured: { script: string; env: Record<string, string> } | undefined;
  await vm.runInNewContext(js, {
    useGithub, outPath: env.SCRIPT, jobKey: env.BWB_JOB_KEY, FISH_VOICE_BOB_DIRECT,
    process: { env, stdout: { write() {} }, stderr: { write() {} } },
    cancel: { check: async () => {} },
    sanitizeSpawnEnv: (value: unknown) => value,
    bwbScriptCommand: (script: string) => ({ cmd: "node", args: [script] }),
    spawnBwbChildWithCancel: async (opts: { cmdArgs: string[]; env: Record<string, string> }) => {
      captured = { script: opts.cmdArgs[0], env: opts.env };
      return { code: 0, stdout: "", stderr: "", cancelled: false, uncertain: false };
    },
    spawnSync: (_cmd: string, args: string[], options: any) => {
      captured = { script: args[0], env: options.env };
      return { status: 0, stdout: "", stderr: "" };
    },
  });
  if (!captured) throw new Error("No real render handoff occurred");
  return captured;
}
