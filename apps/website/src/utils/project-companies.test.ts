import { describe, expect, it } from "vitest";
import {
  isProjectCompanyList,
  linkedCompanies,
  otherCompanyRows,
  projectCompaniesPayload,
} from "./project-companies";

describe("project companies", () => {
  it("round-trips the editor's studio field and the other companies", () => {
    const links = [
      { company_id: 5, role: "manufacturer" },
      { company_id: 1, role: "studio" },
      { company_id: 2, role: "studio" },
    ];
    const rows = otherCompanyRows(1, links);
    expect(rows).toEqual([
      { company_id: 5, role: "manufacturer" },
      { company_id: 2, role: "studio" },
    ]);
    expect(
      projectCompaniesPayload(1, [...rows, { company_id: null, role: "publisher" }, ...rows]),
    ).toEqual([{ company_id: 1, role: "studio" }, ...rows]);
  });

  it("accepts only well-formed lists", () => {
    expect(isProjectCompanyList([{ company_id: 1, role: "studio" }])).toBe(true);
    expect(isProjectCompanyList([{ company_id: 1, role: "distributor" }])).toBe(false);
    expect(isProjectCompanyList([{ company_id: 0, role: "studio" }])).toBe(false);
    expect(isProjectCompanyList({})).toBe(false);
  });

  it("shows studios first and skips links without a company", () => {
    expect(
      linkedCompanies([
        { role: "publisher", company: { id: 3, name: "Publisher" } },
        { role: "studio", company: null },
        { role: "studio", company: { id: 1, name: "Studio" } },
      ]).map((company) => company.id),
    ).toEqual([1, 3]);
  });
});
