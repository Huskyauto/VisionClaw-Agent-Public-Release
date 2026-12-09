import { verifyPackagedBwbWorker } from "./lib/bwb-release-gate";

// Post-publish/local image check. Child credentials are synthetic and network
// access is denied. This is never a real recap, Drive/farm or delivery check.
verifyPackagedBwbWorker().catch((error: unknown) => {
  // The checker sees synthetic credentials only; retain its bounded diagnostic.
  console.error("[bwb-runtime] BLOCKED:", error instanceof Error ? error.message : "readiness was not confirmed");
  process.exitCode = 1;
});
