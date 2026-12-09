import ts from "typescript";
import { modelRetirement } from "../../shared/model-retirement-policy";

export interface RetirementFinding { path: string; line: number; model: string }

/** Inspect consumed model selections, not comments, history or price-map keys. */
export function auditModelSource(path: string, source: string): RetirementFinding[] {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true,
    path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const findings: RetirementFinding[] = [];
  const selection = /^(?:model|modelId|modelName|modelOverride|defaultModel|preferredModels?|fallbackModels?|ttsModel)$/i;
  const variable = /(?:^|_)(?:models?|model_id)$/i;
  const camelVariable = /Model(?:Id|s)?$/;
  const name = (node: ts.Node): string =>
    ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : node.getText(file);
  function consumed(node: ts.StringLiteralLike): boolean {
    if (ts.isPropertyAssignment(node.parent) && node.parent.name === node) return false;
    let selected = false;
    for (let parent: ts.Node | undefined = node.parent, depth = 0; parent && depth < 12; parent = parent.parent, depth++) {
      if (ts.isCallExpression(parent)) {
        const call = parent.expression.getText(file).split(".").pop()!;
        if (/^(?:assertModelNotRetiring|modelRetirement|normalizeRetiredTextModel)$/.test(call)) return false;
        if (/^(?:getClientForModel|createBackgroundCompletion|normalizeModelId|setDefaultModel|setModel)$/.test(call)) selected = true;
      }
      if (ts.isPropertyAssignment(parent) && selection.test(name(parent.name))) selected = true;
      if (ts.isVariableDeclaration(parent) && (variable.test(name(parent.name)) || camelVariable.test(name(parent.name)))) selected = true;
      if (ts.isStatement(parent)) break;
    }
    return selected;
  }
  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node) && modelRetirement(node.text) && consumed(node)) {
      findings.push({ path, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1, model: node.text });
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return findings;
}
