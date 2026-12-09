/** Prepared business programs, not evidence of demand, sales or live checkout. */
export const SPARK_REPLIT_WORKSPACE = {
  key: "spark-replit-income",
  name: "Spark + Replit Business Opportunities",
  description: "Five owner-operated business programs with launch kits, intake, sales drafts and fulfillment checklists. Customer commitments and execution require approval.",
  tags: ["business-opportunity", "spark-replit-income", "owner-only", "revenue", "manual-validation"],
} as const;

export const SPARK_REPLIT_PROGRAMS = [
  {
    slug: "one-useful-ai-improvement",
    name: "One Useful AI Improvement",
    category: "Implementation",
    buyer: "Small agencies, consultants and business owners with one repetitive administrative workflow",
    problem: "AI news does not become a reliable improvement to a real business process.",
    entryOffer: "One agreed workflow improvement, tested on five approved examples, with instructions and one correction round.",
    price: "$199 founding pilot hypothesis; broader work quoted separately",
    expansion: "Separately scoped implementation or maintenance after a measured pilot",
    nextStep: "Read the launch kit, qualify three relevant buyers, and agree the outcome before building.",
    briefPath: "project-assets/spark-replit-business-opportunities/01-ai-improvement.md",
  },
  {
    slug: "ai-automation-rescue",
    name: "AI Automation Rescue & Second Opinion",
    category: "Assessment",
    buyer: "Owners or small agencies with one unreliable or unfinished automation",
    problem: "Repeated repair attempts cost money without showing what failed or whether the workflow is worth saving.",
    entryOffer: "One workflow diagnosis with a reproducible issue, evidence and repair-or-retire recommendation; repair is separate.",
    price: "$99 diagnostic hypothesis; repairs separately scoped and quoted",
    expansion: "Approved repair and a separately priced support window",
    nextStep: "Obtain a redacted workflow and one expected-versus-actual example; agree diagnostic access and scope.",
    briefPath: "project-assets/spark-replit-business-opportunities/02-automation-rescue.md",
  },
  {
    slug: "actionable-opportunity-alerts",
    name: "Actionable Opportunity Alerts",
    category: "Monitoring",
    buyer: "A niche supplier, consultant or agency that can act on a specific public business signal",
    problem: "Broad news digests miss relevant opportunities or bury the action and deadline.",
    entryOffer: "A manually reviewed one-week sample for one niche, with source links, fit, deadlines and proposed next actions.",
    price: "$49/month subscription hypothesis; activate recurring billing only after explicit agreement",
    expansion: "Additional approved sources or a white-label briefing after relevance is demonstrated",
    nextStep: "Choose one buyer and up to five lawful sources; produce a dated sample before starting any subscription.",
    briefPath: "project-assets/spark-replit-business-opportunities/03-opportunity-alerts.md",
  },
  {
    slug: "customer-owned-small-tools",
    name: "Customer-Owned Small Tools",
    category: "Implementation",
    buyer: "Businesses repeating a narrow calculation, CSV cleanup or reporting task",
    problem: "A simple recurring task does not justify another subscription or a large custom application.",
    entryOffer: "One customer-owned local tool, one input/output contract, five acceptance examples and operating instructions.",
    price: "$299 small-tool hypothesis; local/offline scope only unless separately agreed",
    expansion: "Separately quoted changes; no compulsory hosting or subscription",
    nextStep: "Choose a single task and confirm sample inputs, expected outputs and operating environment before quoting.",
    briefPath: "project-assets/spark-replit-business-opportunities/04-customer-owned-tools.md",
  },
  {
    slug: "tested-implementation-kits",
    name: "Tested Demonstrations & Implementation Kits",
    category: "Education",
    buyer: "Business owners and agencies wanting an original, reproducible AI implementation example",
    problem: "Tutorials and tool announcements omit setup details, failures, permissions and actual operating costs.",
    entryOffer: "One original demonstration plus a reusable template or tool, setup guide, test examples and limitations.",
    price: "$49 individual-kit hypothesis; agency reuse rights quoted explicitly",
    expansion: "Separately licensed bundles after buyers validate usefulness",
    nextStep: "Select one original, rights-cleared example from approved research or customer-permitted work and test it from a clean setup.",
    briefPath: "project-assets/spark-replit-business-opportunities/05-implementation-kits.md",
  },
] as const;

export function sparkReplitStarterPrompt(program: (typeof SPARK_REPLIT_PROGRAMS)[number]): string {
  return `Work on ${program.name}. Read ${program.briefPath} and project-assets/spark-replit-business-opportunities/README.md first. Use the exact intake and acceptance checklist; distinguish customer statements, verified evidence and untested assumptions. Spark handles research and intake, Felix coordinates scope and approval, and Replit Agent handles authorized implementation and verification. Prepare the next bounded internal draft; do not claim another agent has acted without its receipt. Do not contact prospects, create customers, charge, subscribe, run paid generation, publish or start customer fulfillment without the required explicit owner approval. No automatic provider retries, new spending authority or safety bypasses. Keep customer data private and use the established authorized delivery process.`;
}

/** Same deterministic, owner-only context for startup provisioning and refresh. */
export const SPARK_REPLIT_KNOWLEDGE = [
  {
    title: "capability:spark_replit_business_launch_kits",
    category: "internal_capability", priority: 1,
    content: `Owner-only prepared business programs, not automatic fulfillment. Open ${SPARK_REPLIT_WORKSPACE.name} in Projects > Business Opportunities. All five are usable; read project-assets/spark-replit-business-opportunities/README.md and the selected brief. Spark researches/intakes, Felix coordinates approvals, Replit Agent implements/verifies. Existing project cards provide Read brief and a draft-only working conversation. No outreach, customer creation, charging, paid generation, recurring billing, publication or delivery without required explicit owner approval. Prices and demand remain hypotheses; preserve existing customer isolation, payment verification and durable delivery gates.`,
  },
  ...SPARK_REPLIT_PROGRAMS.map(program => ({
    title: `capability:spark_replit_business_program:${program.slug}`,
    category: "internal_capability", priority: 1,
    content: `${program.name}\nBuyer: ${program.buyer}\nProblem: ${program.problem}\nOffer: ${program.entryOffer}\nPrice: ${program.price}\nNext: ${program.nextStep}\n${sparkReplitStarterPrompt(program)}`,
  })),
];
