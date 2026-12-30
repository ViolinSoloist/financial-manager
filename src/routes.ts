export const appRoutes = [
  "home",
  "transactions",
  "analytics",
  "budgets",
  "bills",
  "credit-cards",
  "assets",
  "settings",
  "more",
] as const;

export type AppRoute = (typeof appRoutes)[number];
export type ResolvedRoute = AppRoute | "not-found";

const secondaryRoutes: readonly AppRoute[] = [
  "budgets",
  "bills",
  "credit-cards",
  "assets",
  "settings",
];

function isAppRoute(route: string): route is AppRoute {
  return (appRoutes as readonly string[]).includes(route);
}

export function routeFromHash(hash: string): ResolvedRoute {
  const route = hash.startsWith("#") ? hash.slice(1) : hash;
  if (route === "") {
    return "home";
  }

  return isAppRoute(route) ? route : "not-found";
}

export function navigationRouteFor(
  route: ResolvedRoute,
): AppRoute | null {
  if (route === "not-found") {
    return null;
  }

  return secondaryRoutes.includes(route) ? "more" : route;
}
