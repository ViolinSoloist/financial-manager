import { describe, expect, it } from "vitest";
import { navigationRouteFor, routeFromHash } from "./routes";

describe("routeFromHash", () => {
  it("opens the home page when there is no hash", () => {
    expect(routeFromHash("")).toBe("home");
    expect(routeFromHash("#")).toBe("home");
  });

  it("resolves known pages and reports unknown destinations", () => {
    expect(routeFromHash("#transactions")).toBe("transactions");
    expect(routeFromHash("#credit-cards")).toBe("credit-cards");
    expect(routeFromHash("#missing")).toBe("not-found");
  });
});

describe("navigationRouteFor", () => {
  it("keeps the mobile More tab selected on secondary pages", () => {
    expect(navigationRouteFor("bills")).toBe("more");
    expect(navigationRouteFor("credit-cards")).toBe("more");
    expect(navigationRouteFor("more")).toBe("more");
    expect(navigationRouteFor("home")).toBe("home");
    expect(navigationRouteFor("not-found")).toBeNull();
  });
});
