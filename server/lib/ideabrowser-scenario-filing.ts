/**
 * Files the weekly scenario's top picks into the Opportunity Bank as unvalidated
 * Ideas, using only the documented filing fields. Go-to-market text is left out:
 * the report withholds launch instructions unless the decision gate allows them.
 */
import { fileIncomeOpportunity, listIncomeOpportunities } from "./income-opportunities";
import type { Candidate, Scenario } from "./ideabrowser-scenario";

export const SCENARIO_PICKS_TO_FILE = 3;

type Deps = {
  list: (tenantId: number) => Promise<{ id: number; name: string }[]>;
  file: typeof fileIncomeOpportunity;
};

const titleKey = (name: string) => name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
const clip = (text: string, max: number) => text.trim().slice(0, max).trim();

export async function fileScenarioPicks(
  tenantId: number,
  date: string,
  ranked: Scenario[],
  candidates: Candidate[],
  deps: Deps = { list: listIncomeOpportunities, file: fileIncomeOpportunity },
) {
  const filed: { id: number; name: string }[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  if (process.env.INCOME_OPPORTUNITY_FILING_ENABLED === "0") return { filed, skipped, failed };
  const existing = new Set((await deps.list(tenantId)).map((row) => titleKey(row.name)));
  for (const pick of ranked.slice(0, SCENARIO_PICKS_TO_FILE)) {
    const name = clip(pick.name, 160);
    if (existing.has(titleKey(name))) { skipped.push(name); continue; }
    const description = candidates.find((c) => c.id === pick.projectId)?.description || "";
    try {
      const { opportunity, created } = await deps.file(tenantId, {
        name,
        category: "Implementation",
        buyer: "Not yet identified; confirm from the IdeaBrowser source idea.",
        problem: clip(`HYPOTHESIS from IdeaBrowser project #${pick.projectId} (weekly scenario ${date}). ${description}`, 2000),
        entryOffer: "Not yet defined. The weekly scenario approves no launch.",
        nextStep: clip(`Read the ${date} weekly report and test buyer demand before building. Top risk: ${pick.topRisk}`, 1000),
      });
      existing.add(titleKey(name));
      if (created) filed.push({ id: opportunity.id, name }); else skipped.push(name);
    } catch (error) {
      failed.push(`${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { filed, skipped, failed };
}
