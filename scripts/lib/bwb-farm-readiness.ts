/**
 * Read-only admission before paid recap stages. A visible active workflow is
 * evidence of current read access, NOT proof of dispatch permission or a render.
 * Fixed GitHub origin, strict path segments, no redirects and one hard deadline.
 */
export async function checkBwbFarmReadiness(
  token: string, repoSpec: string,
  request: (url: string, options: RequestInit) => Promise<Response> = fetch,
): Promise<void> {
  if (!token) throw new Error("GitHub render credential is missing; restore the render-farm connection before retrying.");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repoSpec) ||
    repoSpec.split("/").some(part => part === "." || part === "..")) {
    throw new Error("Invalid render repository; use owner/repository.");
  }
  const controller = new AbortController();
  let safeFailure: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      safeFailure = "Render-farm readiness timed out; no paid recap stages started. Retry when GitHub is reachable.";
      reject(new Error(safeFailure));
    }, 8_000);
  });
  const check = (async () => {
    const response = await request(
      `https://api.github.com/repos/${repoSpec}/actions/workflows/bwb-render.yml`,
      { method: "GET", redirect: "error", signal: controller.signal, headers: {
        Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "bwb-readiness",
      } },
    );
    if (!response.ok) {
      // Never echo a remote body or transport exception containing credentials.
      safeFailure = `Render-farm readiness HTTP ${response.status}; check GitHub access to the recap workflow before retrying.`;
      throw new Error(safeFailure);
    }
    const workflow = await response.json();
    if (workflow?.state !== "active") {
      safeFailure = "Render-farm workflow is not active; enable the existing recap workflow before retrying.";
      throw new Error(safeFailure);
    }
  })();
  try {
    await Promise.race([check, deadline]);
  } catch {
    throw new Error(safeFailure ?? "Render-farm readiness could not be confirmed; no paid recap stages started. Check GitHub connectivity and retry.");
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
