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
  const { projection, user: userId } = getQuery(event);
  const admin = useSupabaseAdmin().auth.admin;

  if (projection === "admin-list" && userId !== undefined) {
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
