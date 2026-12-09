/** Dispatch authority expiry is not permission to discard received work. */
export class ProjectProcessingWindowExpired extends Error {
  constructor() {
    super("Project processing approval expired; retained work requires owner renewal");
    this.name = "ProjectProcessingWindowExpired";
  }
}
export function isProjectProcessingWindowExpired(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    if (current instanceof ProjectProcessingWindowExpired) return true;
    current = current.cause;
  }
  return false;
}
