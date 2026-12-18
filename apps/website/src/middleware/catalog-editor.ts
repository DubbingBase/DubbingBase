import { canEditCatalog } from "~/utils/catalog-editor-access";

export default defineNuxtRouteMiddleware((to) => {
  const user = useSupabaseUser().value;
  const localePath = useLocalePath();
  if (!user) return navigateTo({ path: localePath("/login"), query: { redirect: to.fullPath } });
  if (!canEditCatalog(user.app_metadata)) return navigateTo(localePath("/"));
});
