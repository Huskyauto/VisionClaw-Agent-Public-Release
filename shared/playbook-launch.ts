import { z } from "zod";

const note = (max = 2000) => z.string().trim().min(10).max(max);
export const offerPlanSchema = z.object({
  title: z.string().trim().min(3).max(120),
  buyer: note(), problem: note(), outcome: note(),
  listingWords: note(6000), prerequisites: note(), limitations: note(),
  licenseAndSupport: note(),
  priceCents: z.number().int().min(0).max(100000),
  platforms: z.array(z.string().trim().min(2).max(80)).min(1).max(5),
}).strict().superRefine((p, ctx) => {
  if (new Set(p.platforms.map(s => s.toLowerCase())).size !== p.platforms.length)
    ctx.addIssue({ code: "custom", path: ["platforms"], message: "Use unique platform names." });
});
export type OfferPlan = z.infer<typeof offerPlanSchema>;
export type LaunchRecord = {
  version: number;
  plan?: OfferPlan;
  plans: { at: string; plan: OfferPlan }[];
  platformTests: { id: string; platform: string; exportId: string; sha256: string;
    at: string; passed: boolean; environment: string; evidence: string;
    reviewer: "owner_attestation" }[];
  qualityReviews: { id: string; targetDigest: string; at: string; passed: boolean;
    outcome: string; accuracy: string; usability: string; rights: string;
    reviewer: "owner_attestation" }[];
  approvals: { id: string; targetDigest: string; at: string;
    kind: "approved" | "withdrawn" }[];
};
export type LaunchStatus = {
  ready: boolean; blockers: string[]; version: number; targetDigest: string | null;
  exportId: string | null; qualityTarget: string | null;
};
