/** Owner-requested full-model upgrade. Flash models and past receipts are not aliases. */
export function upgradeGlmModel(id: string): string {
  const aliases: Record<string, string> = {
    "z-ai/glm-5.3": "z-ai/glm-5.4",
    "openference/glm-5.3": "openference/glm-5.4",
    "glm-5.3": "glm-5.4",
    "GLM-5.3": "GLM-5.4",
  };
  return Object.hasOwn(aliases, id) ? aliases[id] : id;
}
