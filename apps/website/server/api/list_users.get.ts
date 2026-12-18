import type { User } from "@supabase/supabase-js";
import { readProperty } from "@app/shared-logic";
import * as v from "valibot";
import { defineAdminHandler } from "../utils/auth-handlers";
import { useSupabaseAdmin } from "../utils/db/client";

function adminListUser(user: User) {
  return {
    id: user.id,
    email: user.email ?? "",
    created_at: user.created_at,
    app_metadata: {
      role: readProperty(user.app_metadata, "role"),
      blocked: readProperty(user.app_metadata, "blocked") === true,
      trusted: readProperty(user.app_metadata, "trusted") === true,
    },
  };
}

export default defineAdminHandler(async (event) => {
  const { projection, user: userId, page, search } = getQuery(event);
  const supabase = useSupabaseAdmin(event);
  const admin = supabase.auth.admin;

  if (projection === "admin-users-page" && userId === undefined) {
    if (
      (page !== undefined &&
        (typeof page !== "string" || !/^[1-9][0-9]{0,4}$/.test(page) || Number(page) > 10_000)) ||
      (search !== undefined && (typeof search !== "string" || search.length > 254))
    ) {
      throw createError({ statusCode: 400, message: "Invalid user search or page" });
    }
    const { data, error } = await supabase
      .rpc("admin_users_page", {
        p_page: page ? Number(page) : 1,
        p_page_size: 24,
        p_search: typeof search === "string" ? search : "",
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (error || !data) {
      console.error("Could not load admin users page", { code: error?.code });
      throw createError({ statusCode: 503, message: "User list is temporarily unavailable" });
    }
    return data;
  }

  if ((projection === "admin-list" || projection === "admin-users-page") && userId !== undefined) {
    if (!v.is(v.pipe(v.string(), v.uuid()), userId)) {
      throw createError({ statusCode: 400, message: "Invalid user ID" });
    }
    const { data, error } = await admin.getUserById(userId);
    if (error?.status === 404) return { users: [] };
    if (error) throw createError({ statusCode: 500, message: error.message });
    const user = data.user;
    return { users: user && !user.is_anonymous && user.email ? [adminListUser(user)] : [] };
  }

  const { data, error } = await admin.listUsers();
  if (error) {
    throw createError({ statusCode: 500, message: error.message });
  }

  const registeredUsers = data.users.filter((user) => !user.is_anonymous && user.email);
  return {
    users: projection === "admin-list" ? registeredUsers.map(adminListUser) : registeredUsers,
  };
});
