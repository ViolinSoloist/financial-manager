import { navigationRouteFor, routeFromHash } from "./routes";
import { initializeTransactionPage } from "./transaction-page";
import { initializeFixedTemplatesPage } from "./fixed-templates-page";
import { initializeDashboardPage } from "./dashboard-page";
import { initializeAnalyticsPage } from "./analytics-page";

const fixedTemplateCatalog = initializeFixedTemplatesPage();
initializeTransactionPage(fixedTemplateCatalog);
initializeDashboardPage(fixedTemplateCatalog);
initializeAnalyticsPage(fixedTemplateCatalog);

const pages = Array.from(
  document.querySelectorAll<HTMLElement>("[data-page]"),
);
const routeLinks = Array.from(
  document.querySelectorAll<HTMLAnchorElement>("[data-route]"),
);
function renderRoute(): void {
  const route = routeFromHash(window.location.hash);
  const activePage = pages.find((page) => page.dataset.page === route);

  if (!activePage) {
    throw new Error(`A página "${route}" não foi encontrada no documento.`);
  }

  for (const page of pages) {
    page.hidden = page !== activePage;
  }

  const selectedNavigationRoute = navigationRouteFor(route);
  for (const link of routeLinks) {
    const isCurrent =
      link.dataset.route === route ||
      (selectedNavigationRoute !== null &&
        link.dataset.routeGroup === selectedNavigationRoute);

    link.classList.toggle("current", isCurrent);
    if (isCurrent) {
      link.setAttribute("aria-current", "page");
    } else {
      link.removeAttribute("aria-current");
    }
  }

  const title = activePage.dataset.title;
  document.title = `Organiza — ${title ?? "Finanças pessoais"}`;
}

window.addEventListener("hashchange", renderRoute);
renderRoute();
