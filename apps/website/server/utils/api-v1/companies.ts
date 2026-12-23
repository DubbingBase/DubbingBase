import { COMPANY_ROLES } from "@app/shared-logic";
import * as v from "valibot";
import { StudioBody, StudioDetail, StudioRecord } from "./studios";

/** A company is a studio record plus what it does. */
export const companyRole = v.picklist(COMPANY_ROLES);
const roles = v.pipe(v.array(companyRole), v.minLength(1));

export const Company = v.object({ ...StudioRecord.entries, roles: v.array(companyRole) });
export const CompanyDetail = v.object({ ...StudioDetail.entries, roles: v.array(companyRole) });

export const CompanyBody = v.strictObject({ ...StudioBody.entries, roles });

/** A partial `CompanyBody`: only the fields sent are changed. */
export const CompanyUpdate = v.pipe(
  v.strictObject({
    ...StudioBody.entries,
    name: v.optional(StudioBody.entries.name),
    roles: v.optional(roles),
  }),
  v.check((updates) => Object.keys(updates).length > 0, "send at least one field"),
);
