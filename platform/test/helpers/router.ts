// The routes an Express app registers, read from its router's stack (shared by test/accessControl.test.ts and
// test/permissions.test.ts). A layer's handle that is a plain function (the permission gate holds its own router inside
// one) is not walked: only the app's own routes, and those of routers mounted as routers, are listed.

export interface RouteEntry {
  /** Upper-case method names; `_ALL` for a route registered with app.all. */
  methods: string[];
  paths: string[];
}

export function walkRouter(root: unknown): RouteEntry[] {
  const found: RouteEntry[] = [];
  const visit = (stack: unknown): void => {
    if (!Array.isArray(stack)) return;
    for (const layer of stack) {
      const item = layer as {
        route?: { path?: string | string[]; methods?: Record<string, boolean>; stack?: unknown };
        handle?: { stack?: unknown };
      };
      if (item.route) {
        const methods = Object.entries(item.route.methods ?? {})
          .filter(([, yes]) => yes)
          .map(([method]) => method.toUpperCase());
        found.push({ methods, paths: Array.isArray(item.route.path) ? item.route.path : [item.route.path ?? ''] });
      } else if (item.handle?.stack) visit(item.handle.stack);
    }
  };
  const appRouter = (root as { router?: { stack?: unknown } }).router;
  visit(appRouter?.stack);
  return found;
}
