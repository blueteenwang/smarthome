/** Ordered, explicit route registration. Authentication runs before this dispatcher. */
function createRouter(routes) {
  const names = new Set();
  for (const route of routes) {
    if (
      !route.name ||
      names.has(route.name) ||
      typeof route.matches !== "function" ||
      typeof route.handle !== "function"
    ) {
      throw new Error("invalid_or_duplicate_route");
    }
    names.add(route.name);
  }
  return async function dispatch(req, res, parsedUrl) {
    for (const route of routes) {
      if (!route.matches(req, parsedUrl.pathname)) continue;
      await route.handle(req, res, parsedUrl);
      return true;
    }
    return false;
  };
}
module.exports = { createRouter };
