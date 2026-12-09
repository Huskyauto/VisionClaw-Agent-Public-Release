import { SPARK_REPLIT_PROGRAMS, SPARK_REPLIT_WORKSPACE, sparkReplitStarterPrompt } from "../../shared/spark-replit-business-programs";

export type RevenueWorkspaceKey = "customer-revenue-launchpad" | "fable-5" | "work-opportunity-radar" | "spark-replit-income";

export type RevenueIdeaDefinition = {
  slug: string;
  title: string;
  summary: string;
  targetBuyer: string;
  validationState: string;
  briefPath: string;
  starterPrompt: string;
  linkedProjectName?: string;
};

export type RevenueWorkspaceDefinition = {
  key: RevenueWorkspaceKey;
  parentProjectName: string;
  parentProjectDescription: string;
  parentProjectTags: string[];
  ownerOnly: true;
  ideas: RevenueIdeaDefinition[];
};

const MANUAL_VALIDATION_RULE =
  "Keep this as an evidence-led, owner-approved working session. Do not send outreach, create customers, collect payment, or start fulfillment.";

const WORKSPACES: Record<RevenueWorkspaceKey, RevenueWorkspaceDefinition> = {
  "spark-replit-income": {
    key: SPARK_REPLIT_WORKSPACE.key,
    parentProjectName: SPARK_REPLIT_WORKSPACE.name,
    parentProjectDescription: SPARK_REPLIT_WORKSPACE.description,
    parentProjectTags: [...SPARK_REPLIT_WORKSPACE.tags],
    ownerOnly: true,
    ideas: SPARK_REPLIT_PROGRAMS.map(program => ({
      slug: program.slug,
      title: program.name,
      summary: `${program.entryOffer} ${program.price}.`,
      targetBuyer: program.buyer,
      validationState: "Launch kit prepared; customer demand unvalidated",
      briefPath: program.briefPath,
      starterPrompt: sparkReplitStarterPrompt(program),
    })),
  },
  "work-opportunity-radar": {
    key: "work-opportunity-radar",
    parentProjectName: "VisionClaw Work Opportunity Radar",
    parentProjectDescription:
      "Agent-originated project for finding evidence-backed sources of paid work VisionClaw can fulfill.",
    parentProjectTags: ["agent-originated", "money-opportunity", "opportunity-sourcing", "revenue-research"],
    ownerOnly: true,
    ideas: [
      {
        slug: "local-ai-trust-lead-loss-scan",
        title: "Local AI Trust and Lead-Loss Scan",
        summary: "Find local businesses with provable website, mobile, review, form, or AI-search trust gaps and validate one fixed-price audit.",
        targetBuyer: "Local business owner or agency serving local businesses",
        validationState: "Recommended first experiment",
        briefPath: "data/money-opportunities/agent-originated/2026-09-21-work-opportunity-source-channels.md",
        starterPrompt: `Help me run the bounded 20-business Local AI Trust and Lead-Loss Scan. Start by choosing one industry, define the public evidence to inspect, and keep all prospect contact owner-approved. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "government-institutional-opportunities",
        title: "Government and Institutional Opportunities",
        summary: "Monitor solicitations, sources-sought notices, grants, and subcontracting needs that match VisionClaw's current delivery capabilities.",
        targetBuyer: "Agency, institution, or prime contractor",
        validationState: "Ranked",
        briefPath: "data/money-opportunities/agent-originated/2026-09-21-work-opportunity-source-channels.md",
        starterPrompt: `Help me assess one government or institutional notice as a bounded bid/no-bid opportunity. Verify the requirements, fit, deadline, and evidence before recommending action. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "job-posting-manual-work-signals",
        title: "Manual-Work Signals in Job Postings",
        summary: "Use repeated hiring for research, reporting, content operations, or coordination as evidence of costly manual workflows.",
        targetBuyer: "Operations leader or department head",
        validationState: "Ranked",
        briefPath: "data/money-opportunities/agent-originated/2026-09-21-work-opportunity-source-channels.md",
        starterPrompt: `Help me examine public job postings for one repeated, expensive manual workflow that could support an AI Task Fit and Human Agency Audit. Keep conclusions task-focused and do not rank workers. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "agency-consultant-overflow",
        title: "Agency and Consultant Overflow",
        summary: "Identify agencies that sell outcomes VisionClaw can help fulfill through research, audits, reports, decks, media, or content operations.",
        targetBuyer: "Web, marketing, IT, compliance, or advisory firm",
        validationState: "Ranked",
        briefPath: "data/money-opportunities/agent-originated/2026-09-21-work-opportunity-source-channels.md",
        starterPrompt: `Help me define one white-label fulfillment offer for an agency capacity gap. Identify the evidence, narrow deliverable, quality bar, and owner approval before contact. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "public-complaint-review-patterns",
        title: "Public Complaint and Review Patterns",
        summary: "Find repeated concrete pain in public reviews and forums, then test a narrow assessment, remediation, or monitoring offer.",
        targetBuyer: "Product owner, service business, or affected customer segment",
        validationState: "Ranked",
        briefPath: "data/money-opportunities/agent-originated/2026-09-21-work-opportunity-source-channels.md",
        starterPrompt: `Help me analyze one public complaint pattern without collecting unnecessary personal data. Separate repeated evidence from anecdotes and design one reversible validation step. ${MANUAL_VALIDATION_RULE}`,
      },
    ],
  },
  "customer-revenue-launchpad": {
    key: "customer-revenue-launchpad",
    parentProjectName: "Customer Revenue Launchpad",
    parentProjectDescription:
      "Owner-only workspace for evidence-driven customer offers. Manual validation only; no outreach, customer records, payments, or automatic fulfillment.",
    parentProjectTags: ["revenue", "launchpad", "owner-only", "manual-validation"],
    ownerOnly: true,
    ideas: [
      {
        slug: "ai-visibility-trust-audit",
        title: "AI Visibility & Trust Audit",
        summary: "Diagnose how a local business appears to AI and search systems, then identify practical trust signals to strengthen.",
        targetBuyer: "Founder or local-service owner who needs clearer AI and search discoverability",
        validationState: "First proof",
        briefPath: "project-assets/customer-revenue-launchpad/offers/01-ai-visibility-trust-audit.md",
        starterPrompt: `Help me plan one bounded first-proof test for the AI Visibility & Trust Audit. Start by clarifying the buyer signal, test scope, metric, and manual approval point. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "hvac-service-growth-pack",
        title: "HVAC Service Growth Pack",
        summary: "A packaged collection of customer-retention and local-growth materials for established HVAC shops.",
        targetBuyer: "Established HVAC shop",
        validationState: "Planned",
        briefPath: "project-assets/customer-revenue-launchpad/offers/02-hvac-service-growth-pack.md",
        starterPrompt: `Help me turn the HVAC Service Growth Pack into a small, evidence-led validation plan. Identify the narrowest buyer problem, a proof artifact, and an approval checkpoint before any contact. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "marketing-agency-client-operations-pack",
        title: "Marketing Agency Client Operations Pack",
        summary: "A practical operations pack for small agencies that want more consistent client delivery and visibility.",
        targetBuyer: "Small marketing agency owner",
        validationState: "Planned",
        briefPath: "project-assets/customer-revenue-launchpad/offers/03-marketing-agency-client-operations-pack.md",
        starterPrompt: `Help me define the smallest defensible validation step for the Marketing Agency Client Operations Pack. Focus on the buyer pain, an observable result, and what needs manual approval. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "executive-intelligence-subscription",
        title: "Executive Intelligence Subscription",
        summary: "A recurring decision-support briefing for operators who need timely, synthesized intelligence in a narrow niche.",
        targetBuyer: "Niche operator who makes time-sensitive decisions",
        validationState: "Planned",
        briefPath: "project-assets/customer-revenue-launchpad/offers/04-executive-intelligence-subscription.md",
        starterPrompt: `Help me design a safe first validation for the Executive Intelligence Subscription. Define the niche, decision job, evidence to collect, and a manual review point before any recurring delivery. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "ai-readiness-governance-audit",
        title: "AI Readiness & Governance Audit",
        summary: "An assessment to help owners prepare teams to adopt AI with practical safeguards and operating clarity.",
        targetBuyer: "Owner preparing teams to use AI responsibly",
        validationState: "Planned",
        briefPath: "project-assets/customer-revenue-launchpad/offers/05-ai-readiness-governance-audit.md",
        starterPrompt: `Help me outline an evidence-led first proof for the AI Readiness & Governance Audit. Start with the buyer's current risk, a narrow assessment scope, and a manual owner decision before anything is delivered. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "hvac-invoice-processing-pilot",
        title: "HVAC Invoice Processing Pilot",
        summary: "Measure human-reviewed invoice header extraction accuracy and net entry-time savings on 20 approved documents before offering a paid pilot.",
        targetBuyer: "HVAC shop owner or office manager handling supplier invoices",
        validationState: "Offline evaluator ready; customer evidence required",
        briefPath: "project-assets/customer-revenue-launchpad/offers/06-hvac-invoice-processing-pilot.md",
        starterPrompt: `Help me validate the HVAC Invoice Processing Pilot. Read project-assets/customer-revenue-launchpad/offers/06-hvac-invoice-processing-pilot.md. Use scripts/evaluate-invoice-pilot.ts for operator-supplied results; it scores five header fields and timing, not document extraction. Start with --demo. Never upload real invoices or send them to a model without explicit customer approval for that exact processing location. No new model installs or laptop changes. A synthetic score is not customer evidence; a pass only supports a supervised paid pilot, never automatic accounting entries. ${MANUAL_VALIDATION_RULE}`,
      },
    ],
  },
  "fable-5": {
    key: "fable-5",
    parentProjectName: "5 Money Making Ideas (Fable 5 Review — 2026-07-23)",
    parentProjectDescription:
      "Owner-only folder for five live revenue concepts from the Fable 5 capability-expansion review. Each idea has its own working project and supporting material.",
    parentProjectTags: ["revenue", "fable-5", "revenue-ideas", "owner-only", "workspace-folder"],
    ownerOnly: true,
    ideas: [
      {
        slug: "hvac-contractor-document-packs",
        title: "Idea 1: HVAC Contractor Document Packs",
        summary: "Fixed-price, done-for-you marketing and office packages for HVAC shops, designed as a fast path to a clear proof of demand.",
        targetBuyer: "HVAC shop owner",
        validationState: "Ready to validate",
        briefPath: "project-assets/5-money-making-ideas/idea-1-hvac-document-packs/README.md",
        linkedProjectName: "Idea 1: HVAC Contractor Document Packs",
        starterPrompt: `Help me work on the HVAC Contractor Document Packs idea. Start by choosing one narrow package and one measurable proof step. Keep the work manual and owner-approved; do not contact prospects or send anything. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "visionclaw-dfy-deployment",
        title: "Idea 2: VisionClaw Done-For-You Deployment",
        summary: "Package VisionClaw installation, safety configuration, integrations, and onboarding as a professional service.",
        targetBuyer: "Operator or agency that wants an AI system deployed safely",
        validationState: "Ready to validate",
        briefPath: "project-assets/5-money-making-ideas/idea-2-dfy-deployment/README.md",
        linkedProjectName: "Idea 2: VisionClaw Done-For-You Deployment",
        starterPrompt: `Help me work on the VisionClaw Done-For-You Deployment idea. Define a narrow first engagement, proof criteria, and the manual approval needed before any outreach or delivery. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "ai-native-readiness-audit",
        title: "Idea 3: AI-Native Readiness Audit — Sell It Warm",
        summary: "A warm, buyer-specific readiness assessment that turns existing AI adoption uncertainty into a clear next step.",
        targetBuyer: "Owner or team already considering AI adoption",
        validationState: "Ready to validate",
        briefPath: "project-assets/5-money-making-ideas/idea-3-ai-readiness-audit/README.md",
        linkedProjectName: "Idea 3: AI-Native Readiness Audit — Sell It Warm",
        starterPrompt: `Help me work on the AI-Native Readiness Audit idea. Identify the warm buyer signal, a bounded assessment, and evidence that would justify a next step. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "niche-intelligence-subscriptions",
        title: "Idea 4: Niche Intelligence Subscriptions",
        summary: "Recurring niche research and decision support for operators who need an actionable view of a changing market.",
        targetBuyer: "Niche operator with recurring intelligence needs",
        validationState: "Ready to validate",
        briefPath: "project-assets/5-money-making-ideas/idea-4-niche-intelligence-subscriptions/README.md",
        linkedProjectName: "Idea 4: Niche Intelligence Subscriptions",
        starterPrompt: `Help me work on the Niche Intelligence Subscriptions idea. Choose a tightly defined niche, identify a recurring decision job, and design one evidence-led proof without sending or publishing anything. ${MANUAL_VALIDATION_RULE}`,
      },
      {
        slug: "marketplace-gigs-tenant-subscriptions",
        title: "Idea 5: Marketplace Gigs + Tenant Subscriptions",
        summary: "Use focused marketplace work to prove buyer demand and build toward repeatable tenant subscriptions.",
        targetBuyer: "Small business buyer with a defined AI or operations job",
        validationState: "Ready to validate",
        briefPath: "project-assets/5-money-making-ideas/idea-5-marketplace-gigs/README.md",
        linkedProjectName: "Idea 5: Marketplace Gigs + Tenant Subscriptions",
        starterPrompt: `Help me work on the Marketplace Gigs + Tenant Subscriptions idea. Select one contained service, define an evidence-based outcome, and identify the manual approval point before any marketplace action. ${MANUAL_VALIDATION_RULE}`,
      },
    ],
  },
};

export function getRevenueWorkspace(key: RevenueWorkspaceKey): RevenueWorkspaceDefinition {
  return WORKSPACES[key];
}

export function getRevenueWorkspaceByProjectName(projectName: string): RevenueWorkspaceDefinition | null {
  return Object.values(WORKSPACES).find((workspace) => workspace.parentProjectName === projectName) || null;
}

export function getRevenueWorkspaceIdea(
  key: RevenueWorkspaceKey,
  slug: string
): RevenueIdeaDefinition | null {
  return WORKSPACES[key].ideas.find((idea) => idea.slug === slug) || null;
}

export function getRevenueWorkspaceKeys(): RevenueWorkspaceKey[] {
  return Object.keys(WORKSPACES) as RevenueWorkspaceKey[];
}