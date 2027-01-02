// Facts that two files must agree on but cannot share by import. Run by
// check-architecture.mjs; failing fixtures are in check-architecture.test.mjs.
import { globSync, readdirSync, readFileSync } from "node:fs";
import ts from "typescript";

const API = "packages/api-client/src/api.ts";
const BACKEND_APP = "apps/backend/src/app.ts";
const PROXIES = ["functions/api/[[path]].ts", "apps/highscore/functions/api/[[path]].ts"];
const AASA = "functions/.well-known/apple-app-site-association.ts";
const WORKSHOP_APP = "apps/workshop/app";
// Root functions/ entries that serve no page of their own.
const NOT_PAGES = new Set(["api", "og"]);

const disk = {
  read: (file) => readFileSync(file, "utf8"),
  /** Workshop's Expo Router files, relative to its app directory. */
  workshopRoutes: () =>
    globSync(`${WORKSHOP_APP}/**/*.tsx`).map((file) =>
      file.replaceAll("\\", "/").slice(WORKSHOP_APP.length + 1),
    ),
  /** Directories in the repo-root functions/ tree. */
  functionDirs: () =>
    readdirSync("functions", { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
};

function find(source, match) {
  let found;
  (function visit(node) {
    if (!found && match(node)) found = node;
    if (!found) ts.forEachChild(node, visit);
  })(source);
  return found;
}

function strings(node) {
  const values = [];
  (function visit(part) {
    if (ts.isStringLiteralLike(part)) values.push(part.text);
    ts.forEachChild(part, visit);
  })(node);
  return values;
}

/** The URL a route file serves, without groups: `(tabs)/(lists)/list/[id]/add.tsx` → `/list/*`. */
function linkPattern(route) {
  const segments = route.replace(/\.tsx$/, "").split("/");
  const url = segments.filter((segment) => !/^\(.*\)$/.test(segment));
  const dynamic = url.findIndex((segment) => segment.startsWith("["));
  return dynamic < 1 ? undefined : `/${url.slice(0, dynamic).join("/")}/*`;
}

/** Every disagreement, as messages that name both files. Tests pass their own `repo`. */
export function parityErrors(repo = disk) {
  const errors = [];
  const parse = (file) =>
    ts.createSourceFile(file, repo.read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  /** A rename must not switch the check off, so an unreadable fact is a failure. */
  const need = (file, what, node) => {
    if (!node) {
      errors.push(
        `${file} no longer declares ${what} where scripts/architecture-parity.mjs reads it. Update that check.`,
      );
    }
    return node;
  };

  const method = need(
    API,
    "the ApiRequest method union",
    find(parse(API), (n) => ts.isPropertySignature(n) && n.name.getText() === "method" && n.type),
  );
  const allow = need(
    BACKEND_APP,
    "allowMethods",
    find(
      parse(BACKEND_APP),
      (n) => ts.isPropertyAssignment(n) && n.name.getText() === "allowMethods",
    ),
  );
  if (method && allow) {
    const client = strings(method);
    const server = strings(allow).filter((name) => name !== "OPTIONS");
    const missing = client.filter((name) => !server.includes(name));
    const extra = server.filter((name) => !client.includes(name));
    if (missing.length) {
      errors.push(
        `${BACKEND_APP} CORS allowMethods lacks ${missing.join(", ")}, which ${API} can send. Browsers would fail the preflight.`,
      );
    }
    if (extra.length) {
      errors.push(
        `${API} cannot send ${extra.join(", ")}, which ${BACKEND_APP} allows. Update the method union and allowMethods together.`,
      );
    }
  }

  for (const name of ["PUBLIC_IMAGE_PATHS", "keepsUpstreamCaching"]) {
    const [workshop, highscore] = PROXIES.map((file) => {
      const node = need(
        file,
        name,
        find(
          parse(file),
          (n) =>
            (ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) &&
            n.name?.getText() === name,
        ),
      );
      return node?.getText().replace(/\s+/g, " ");
    });
    if (workshop && highscore && workshop !== highscore) {
      errors.push(
        `${name} differs between ${PROXIES.join(" and ")}. Both sites proxy the same API, so copy the change to the other file.`,
      );
    }
  }

  const components = need(
    AASA,
    "components",
    find(parse(AASA), (n) => ts.isPropertyAssignment(n) && n.name.getText() === "components"),
  );
  if (components) {
    const claimed = new Set(strings(components.initializer).filter((value) => value !== "/"));
    const routes = repo.workshopRoutes();
    const opened = new Set(routes.map(linkPattern).filter(Boolean));
    for (const pattern of claimed) {
      if (!opened.has(pattern)) {
        errors.push(
          `${AASA} claims ${pattern}, but ${WORKSHOP_APP} has no such route. Installed apps would open "not found".`,
        );
      }
    }
    // A link route sits outside the tab shell; its Pages Function serves the preview.
    const links = new Set(routes.filter((route) => !route.startsWith("(")).map(linkPattern));
    for (const dir of repo.functionDirs()) {
      if (/^[._]/.test(dir) || NOT_PAGES.has(dir)) continue;
      for (const pattern of opened) if (pattern.startsWith(`/${dir}/`)) links.add(pattern);
    }
    for (const pattern of links) {
      if (pattern && !claimed.has(pattern)) {
        errors.push(
          `${AASA} does not claim ${pattern}, so that shared link opens Safari on a phone with the app. Add it to components.`,
        );
      }
    }
  }
  return errors;
}
