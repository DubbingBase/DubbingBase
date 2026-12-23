import {
  COMPANY_ROLES,
  isRecord,
  type CompanyRole,
  type ProjectCompanyLink,
} from "@app/shared-logic";

export type ProjectCompanyInput = { company_id: number; role: CompanyRole };
/** An editor row; `company_id` is null until a company is picked. */
export type ProjectCompanyRow = { company_id: number | null; role: CompanyRole };

export const MAX_PROJECT_COMPANIES = 20;

export function isCompanyRole(value: unknown): value is CompanyRole {
  return COMPANY_ROLES.some((role) => role === value);
}

export function isProjectCompanyList(value: unknown): value is ProjectCompanyInput[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_PROJECT_COMPANIES &&
    value.every(
      (entry) =>
        isRecord(entry) &&
        Object.keys(entry).length === 2 &&
        typeof entry.company_id === "number" &&
        Number.isSafeInteger(entry.company_id) &&
        entry.company_id > 0 &&
        isCompanyRole(entry.role),
    )
  );
}

/** A project's companies besides its main dubbing studio, which the editors pick on its own. */
export function otherCompanyRows(
  studioId: number | null,
  links: readonly { company_id: number; role: string }[],
): ProjectCompanyRow[] {
  return links.flatMap(({ company_id, role }) =>
    isCompanyRole(role) && !(role === "studio" && company_id === studioId)
      ? [{ company_id, role }]
      : [],
  );
}

/** The full list to save: the main studio first, so it stays `studio_id`. */
export function projectCompaniesPayload(
  studioId: number | null,
  rows: readonly ProjectCompanyRow[],
): ProjectCompanyInput[] {
  const main: ProjectCompanyRow[] = [{ company_id: studioId, role: "studio" }];
  const entries = new Map<string, ProjectCompanyInput>();
  for (const { company_id, role } of [...main, ...rows]) {
    if (company_id !== null) entries.set(`${role}:${company_id}`, { company_id, role });
  }
  return [...entries.values()];
}

/** Companies to show on a media page: studios first, then makers and publishers. */
export function linkedCompanies(links: readonly ProjectCompanyLink[] | null | undefined) {
  const order = (role: string) => COMPANY_ROLES.findIndex((known) => known === role);
  return (links ?? [])
    .flatMap(({ role, company }) => (company ? [{ ...company, roles: [role] }] : []))
    .toSorted((a, b) => order(a.roles[0] ?? "") - order(b.roles[0] ?? ""));
}
