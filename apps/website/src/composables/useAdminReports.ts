import type { Enums, Tables } from "@app/supabase/types";

export type UserReport = Tables<"user_reports">;
type UserReportStatus = Enums<"user_report_status">;

export const ADMIN_REPORTS_PAGE_SIZE = 50;

export const useAdminReports = () => {
  const supabase = useSupabaseClient();

  const fetchReports = async (page: number, reportId?: string) => {
    const firstRow = reportId ? 0 : (page - 1) * ADMIN_REPORTS_PAGE_SIZE;
    const query = supabase
      .from("user_reports")
      .select("id,reason,details,target_url,reporter_id,status,created_at", {
        count: "exact",
      });
    if (reportId) query.eq("id", reportId);
    const { data, count, error } = await query
      .order("created_at", { ascending: false })
      .order("id", { ascending: true })
      .range(firstRow, firstRow + ADMIN_REPORTS_PAGE_SIZE - 1);

    if (error) throw error;

    return { reports: data ?? [], total: count ?? 0 };
  };

  const updateReportStatus = async (id: UserReport["id"], status: UserReportStatus) => {
    const { error } = await supabase.from("user_reports").update({ status }).eq("id", id);

    if (error) throw error;
  };

  return { fetchReports, updateReportStatus };
};
