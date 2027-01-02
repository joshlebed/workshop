// Inspect TypeScript syntax so comments, formatting and aliased imports don't
// change the outcome. Run from the repo root, including CI's gitless tarball.
// Every failure names the replacement at the offending line. To silence a
// noisy rule, disable only that rule and keep its failing fixture in
// check-architecture.test.mjs (marked `todo`) until the rule returns.
import { globSync, readFileSync } from "node:fs";
import { posix as path } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const packageFiles = globSync("{apps,packages}/*/package.json").map((file) => ({
  root: path.dirname(file.replaceAll("\\", "/")),
  manifest: JSON.parse(readFileSync(file, "utf8")),
}));
const workspaces = new Map(packageFiles.map(({ root, manifest }) => [manifest.name, root]));
const exportMaps = new Map(
  packageFiles.map(({ root, manifest }) => [root, manifest.exports ?? {}]),
);

const SHARED = "packages/shared";
const UI = "packages/ui";
const CLIENT = "packages/api-client";
const SHARED_BARREL = new Set(["", "src", "src/index", "src/index.ts", "src/index.js"]);

// apps/highscore/CLAUDE.md: visuals come from src/theme; @workshop/ui supplies
// behavior, plus the unthemed drawing code listed in HIGHSCORE_UNTHEMED. Keep
// these lists in step with that guide.
const HIGHSCORE_UI_NAMES = new Set([
  "haptics",
  "confirm",
  "openExternalUrl",
  "formatRelative",
  "goBack",
  "REORDER_ACTIVATION",
  "REORDER_AUTOSCROLL",
  "GoogleSignInButton",
]);
const HIGHSCORE_UI_SUBPATHS = new Set(["clipboard", "navigation", "reorder", "share"]);
// The only presentation code HighScore shares with Workshop. It carries no look
// of its own, so only src/theme may import it, to bind HighScore's.
const HIGHSCORE_THEME = "apps/highscore/src/theme/";
const HIGHSCORE_UNTHEMED = new Map([
  [
    "charts",
    new Set([
      "BarChart",
      "BarChartProps",
      "ChartLook",
      "HorizontalBars",
      "HorizontalBarsProps",
      "StackedAreaChart",
      "StackedAreaChartProps",
    ]),
  ],
  ["pull-to-refresh", new Set(["PullToRefresh", "PullToRefreshLook", "PullToRefreshProps"])],
]);
// Code both apps draw with. Importing anything else from the repo could carry
// Workshop's tokens into HighScore.
const UNTHEMED = `${UI}/src/unthemed/`;
const HIGHSCORE_UI_HINT =
  "@workshop/ui supplies only behavior helpers to HighScore (haptics, confirm, openExternalUrl, formatRelative, goBack, REORDER_*, GoogleSignInButton and the /clipboard /navigation /reorder /share subpaths).";

const authFiles = new Set([
  "apps/workshop/src/hooks/useAuth.tsx",
  "apps/highscore/src/hooks/useAuth.tsx",
  "packages/api-client/src/authBootstrap.ts",
  "packages/api-client/src/authSession.ts",
]);
const AUTH_TYPES = new Set(["AuthResponse", "Me", "User", "AuthImpersonation"]);
const AUTH_FIX =
  "Use apiRequestParsed with authResponseSchema, meSchema or userResponseSchema from @workshop/shared/auth.";

// Unchecked responses still to migrate: how many `apiRequest` calls each module
// may make that claim a body type (`apiRequest<T>`, or no type argument, which
// takes T from the caller). A module not listed may have none, so new code
// starts with apiRequestParsed. When calls move over, lower the number (the
// checker prints a note when one can shrink) and delete the line at 0.
const claimCeilings = new Map([
  ["apps/highscore/src/admin/feedbackQuery.ts", 6],
  ["apps/highscore/src/api/admin.ts", 6],
  ["apps/highscore/src/api/feedback.ts", 10],
  ["apps/highscore/src/api/inbox.ts", 2],
  ["apps/highscore/src/api/moderation.ts", 4],
  ["apps/highscore/src/api/notifications.ts", 5],
  ["apps/highscore/src/api/release.ts", 4],
  ["apps/highscore/src/api/telemetry.ts", 2],
  ["apps/highscore/src/api/users.ts", 2],
  ["apps/highscore/src/games/api/challenges.ts", 2],
  ["apps/highscore/src/games/api/gameDetail.ts", 2],
  ["apps/highscore/src/games/api/games.ts", 14],
  ["apps/highscore/src/games/api/teach.ts", 3],
  ["apps/highscore/src/lib/crashReport/index.ts", 1],
  ["apps/workshop/src/api/activity.ts", 2],
  ["apps/workshop/src/api/admin.ts", 1],
  ["apps/workshop/src/api/albumLibrary.ts", 2],
  ["apps/workshop/src/api/invites.ts", 2],
  ["apps/workshop/src/api/items.ts", 11],
  ["apps/workshop/src/api/letterboxd.ts", 3],
  ["apps/workshop/src/api/linkPreview.ts", 1],
  ["apps/workshop/src/api/lists.ts", 16],
  ["apps/workshop/src/api/members.ts", 1],
  ["apps/workshop/src/api/search.ts", 2],
  ["apps/workshop/src/api/share.ts", 6],
  ["apps/workshop/src/api/sources.ts", 4],
  ["apps/workshop/src/api/telemetry.ts", 1],
  ["apps/workshop/src/api/users.ts", 2],
  ["apps/workshop/src/api/views.ts", 3],
  ["packages/api-client/src/friends.ts", 2],
]);

// Tests share one migrated database setup. Only these may build PGlite by
// hand: the setup itself, and tests that stop partway through the migrations.
const TEST_DB = "apps/backend/src/test/createTestDb.ts";
const handBuiltPglite = new Set([
  TEST_DB,
  "apps/backend/src/db/displayNameMigration.test.ts",
  "apps/backend/src/db/oneOrderMigration.test.ts",
  "apps/backend/src/db/sharedScoreMigration.test.ts",
  "apps/backend/src/lib/gameCode/seed.test.ts",
]);
const PGLITE_MODULE = /^(?:@electric-sql\/pglite|drizzle-orm\/pglite)(?:\/|$)/;

function ownerOf(to) {
  return to.match(/^(?:apps|packages)\/[^/]+/)?.[0];
}

// Map a specifier to a repo path for workspace targets, or leave it as-is.
function resolve(file, specifier) {
  if (specifier.startsWith(".")) return { to: path.join(path.dirname(file), specifier) };
  const app = file.match(/^apps\/[^/]+\//)?.[0];
  if (app && specifier.startsWith("@/")) {
    return { to: path.join(`${app}src`, specifier.slice(2)) };
  }
  for (const [name, root] of workspaces) {
    if (specifier !== name && !specifier.startsWith(`${name}/`)) continue;
    const subpath = specifier.slice(name.length + 1);
    const target = exportMaps.get(root)[subpath ? `./${subpath}` : "."];
    const to = typeof target === "string" ? path.join(root, target) : path.join(root, subpath);
    return { to, pkg: name, subpath };
  }
  return { to: specifier };
}

function isSharedBarrel(to) {
  return (
    to === SHARED || (to.startsWith(`${SHARED}/`) && SHARED_BARREL.has(to.slice(SHARED.length + 1)))
  );
}

// Runtime names exported by each @workshop/shared subpath, for suggestions.
let sharedSubpaths;
function sharedSubpathFor(name) {
  if (!sharedSubpaths) {
    sharedSubpaths = new Map();
    for (const [key, target] of Object.entries(exportMaps.get(SHARED) ?? {})) {
      if (key === "." || typeof target !== "string") continue;
      let text;
      try {
        text = readFileSync(path.join(SHARED, target), "utf8");
      } catch {
        continue;
      }
      const source = ts.createSourceFile(target, text, ts.ScriptTarget.Latest, false);
      for (const statement of source.statements) {
        const exported = statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        const names = [];
        if (exported && ts.isVariableStatement(statement)) {
          for (const d of statement.declarationList.declarations)
            names.push(d.name.getText?.(source));
        } else if (
          exported &&
          (ts.isFunctionDeclaration(statement) ||
            ts.isClassDeclaration(statement) ||
            ts.isEnumDeclaration(statement))
        ) {
          names.push(statement.name?.text);
        } else if (
          ts.isExportDeclaration(statement) &&
          !statement.isTypeOnly &&
          statement.exportClause &&
          ts.isNamedExports(statement.exportClause)
        ) {
          for (const e of statement.exportClause.elements)
            if (!e.isTypeOnly) names.push(e.name.text);
        }
        for (const n of names) if (n && !sharedSubpaths.has(n)) sharedSubpaths.set(n, key.slice(2));
      }
    }
  }
  return sharedSubpaths.get(name);
}

function barrelFix(name) {
  if (name === "default") name = undefined;
  const subpath = name && sharedSubpathFor(name);
  if (subpath) return `Import ${name} from "@workshop/shared/${subpath}".`;
  if (name) {
    return `Move ${name} to a subpath such as @workshop/shared/constants, or use import type if it is a type.`;
  }
  return "Import named values from an explicit subpath such as @workshop/shared/constants.";
}

// The only unchecked response in these modules is an ignored sign-out body.
function ignoredSignOut(call) {
  return (
    !call.typeArguments &&
    ts.isAwaitExpression(call.parent) &&
    ts.isExpressionStatement(call.parent.parent) &&
    requestPath(call) === "/v1/auth/signout"
  );
}

function requestPath(call) {
  const [request] = call.arguments;
  if (!request || !ts.isObjectLiteralExpression(request)) return undefined;
  for (const property of request.properties) {
    if (
      ts.isPropertyAssignment(property) &&
      property.name.getText() === "path" &&
      ts.isStringLiteralLike(property.initializer)
    ) {
      return property.initializer.text;
    }
    if (
      ts.isPropertyAssignment(property) &&
      property.name.getText() === "path" &&
      ts.isTemplateExpression(property.initializer)
    ) {
      return property.initializer.head.text;
    }
  }
  return undefined;
}

function literalText(node) {
  if (!node) return undefined;
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node)) {
    return [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("");
  }
  return undefined;
}

function typeNames(type) {
  const names = [];
  (function walk(node) {
    if (ts.isTypeReferenceNode(node)) names.push(node.typeName.getText());
    ts.forEachChild(node, walk);
  })(type);
  return names;
}

export function inspectSource(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const errors = [];
  const notes = [];
  function fail(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    errors.push(`${file}:${line + 1} ${message}`);
  }
  const app = file.match(/^apps\/[^/]+\//)?.[0];
  const edge = file.match(/^(?:apps\/[^/]+\/)?functions\//)?.[0];
  const owner = ownerOf(file);
  const metro = !edge && ["apps/workshop", "apps/highscore", UI, CLIENT].includes(owner ?? "");
  const auth = authFiles.has(file);
  // Transport tests call apiRequest on auth paths to exercise the client itself.
  const requests = metro && !/\.test\.[jt]sx?$/.test(file);
  const unchecked = new Set(["apiRequest"]);
  const claims = [];
  let buildsPglite = false;

  // names: null when the whole module is loaded (namespace, export *, require).
  function checkImport(node, specifier, { typeOnly = false, names = null } = {}) {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    const { to, pkg, subpath } = resolve(file, specifier.text);
    const target = ownerOf(to);
    if (!typeOnly && PGLITE_MODULE.test(specifier.text)) {
      const reported = buildsPglite;
      buildsPglite = true;
      if (!reported && !handBuiltPglite.has(file)) {
        return fail(
          node,
          `Use createTestDb from ${TEST_DB} instead of building PGlite by hand. A test that must stop partway through the migrations can be added to handBuiltPglite in scripts/check-architecture.mjs.`,
        );
      }
    }
    if (
      edge &&
      !typeOnly &&
      (/^(apps|packages)\//.test(to) || specifier.text.startsWith(".")) &&
      !to.startsWith(edge)
    ) {
      return fail(
        node,
        "Keep Pages runtime helpers inside this functions/ tree. Use import type for contracts.",
      );
    }
    if (!edge && to.startsWith("apps/") && !(app && to.startsWith(app))) {
      return fail(
        node,
        "Move reusable code to packages/ instead of importing another app's source.",
      );
    }
    if (owner === SHARED && (target === UI || target === CLIENT)) {
      return fail(
        node,
        `@workshop/shared holds contracts and pure rules, so it cannot import ${target === UI ? "@workshop/ui" : "@workshop/api-client"}. Keep the type or schema in shared and move the caller into ${target === UI ? "@workshop/ui or the app" : "@workshop/api-client"}.`,
      );
    }
    if (owner === CLIENT && target === UI) {
      return fail(
        node,
        "@workshop/api-client owns transport and cannot import @workshop/ui. Return data or a callback and let @workshop/ui or the app render it.",
      );
    }
    if (file.startsWith(UNTHEMED) && target && !to.startsWith(UNTHEMED)) {
      return fail(
        node,
        "packages/ui/src/unthemed is drawn by both apps, so it cannot import a theme or any other repo code. Take the value through the look prop and set it in each app's theme.",
      );
    }
    if (owner === "apps/highscore" && target === UI) {
      const unthemed = pkg && HIGHSCORE_UNTHEMED.get(subpath);
      if (unthemed) {
        if (!file.startsWith(HIGHSCORE_THEME)) {
          return fail(
            node,
            `@workshop/ui/${subpath} has no look of its own. Import the HighScore version from "@/theme".`,
          );
        }
        if (!names) {
          return fail(node, `Import named pieces from "@workshop/ui/${subpath}".`);
        }
        for (const part of names) {
          if (!unthemed.has(part.name)) {
            fail(
              part.node,
              `HighScore may not share ${part.name}. @workshop/ui/${subpath} supplies only ${[...unthemed].join(", ")}.`,
            );
          }
        }
        return;
      }
      if (pkg && subpath && HIGHSCORE_UI_SUBPATHS.has(subpath)) return;
      if (!pkg || subpath || !names) {
        return fail(
          node,
          `Import named helpers from "@workshop/ui" or a permitted subpath, and visuals from "@/theme". ${HIGHSCORE_UI_HINT}`,
        );
      }
      for (const part of names) {
        if (!HIGHSCORE_UI_NAMES.has(part.name)) {
          fail(
            part.node,
            `HighScore draws ${part.name} from its own theme. Import it from "@/theme" instead. ${HIGHSCORE_UI_HINT}`,
          );
        }
      }
      return;
    }
    if (metro && !typeOnly && isSharedBarrel(to)) {
      const values = names?.filter((part) => !part.typeOnly);
      if (!values) {
        return fail(
          node,
          `Metro cannot load the @workshop/shared barrel at runtime. ${barrelFix()}`,
        );
      }
      for (const part of values) {
        const what = part.name === "default" ? "a default import" : part.name;
        fail(
          part.node,
          `Metro cannot load ${what} from the @workshop/shared barrel. ${barrelFix(part.name)}`,
        );
      }
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      let names = null;
      if (clause && (!bindings || ts.isNamedImports(bindings))) {
        names = (bindings?.elements ?? []).map((part) => ({
          name: (part.propertyName ?? part.name).text,
          typeOnly: clause.isTypeOnly || part.isTypeOnly,
          node: part,
        }));
        if (clause.name) {
          names.unshift({ name: "default", typeOnly: clause.isTypeOnly, node: clause.name });
        }
      }
      checkImport(node, node.moduleSpecifier, {
        typeOnly: !!clause?.isTypeOnly || (!!names?.length && names.every((n) => n.typeOnly)),
        names,
      });
      for (const part of bindings && ts.isNamedImports(bindings) ? bindings.elements : []) {
        const name = (part.propertyName ?? part.name).text;
        if (name === "apiRequest") unchecked.add(part.name.text);
        retiredListType(part, name);
      }
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause;
      const names =
        clause && ts.isNamedExports(clause)
          ? clause.elements.map((part) => ({
              name: (part.propertyName ?? part.name).text,
              typeOnly: node.isTypeOnly || part.isTypeOnly,
              node: part,
            }))
          : null;
      checkImport(node, node.moduleSpecifier, {
        typeOnly: node.isTypeOnly || (!!names?.length && names.every((n) => n.typeOnly)),
        names,
      });
      for (const part of names ?? []) retiredListType(part.node, part.name);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      checkImport(node, node.moduleReference.expression, { typeOnly: node.isTypeOnly });
    } else if (ts.isCallExpression(node)) {
      const fn = node.expression;
      if (
        fn.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(fn) && fn.text === "require")
      ) {
        checkImport(node, node.arguments[0]);
      }
      const name = ts.isIdentifier(fn) ? fn.text : fn.name?.text;
      if (requests && unchecked.has(name)) checkUncheckedCall(node);
      if (requests && name === "fetch" && literalText(node.arguments[0])?.includes("/v1/auth/")) {
        fail(node, `Call auth endpoints through the API client. ${AUTH_FIX}`);
      }
    } else if (
      auth &&
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      ["unknown", ...AUTH_TYPES].includes(node.type.getText())
    ) {
      fail(node, "Validate the response with an auth schema before storing it.");
    }
    ts.forEachChild(node, visit);
  }

  // One error per call: an auth response gets the message that names its schema.
  function checkUncheckedCall(call) {
    const [claim] = call.typeArguments ?? [];
    if (ignoredSignOut(call)) return;
    if (auth || requestPath(call)?.startsWith("/v1/auth/")) return fail(call, AUTH_FIX);
    const authClaim = claim && typeNames(claim).find((n) => AUTH_TYPES.has(n));
    if (authClaim) {
      return fail(
        call,
        `apiRequest<${authClaim}> claims an auth shape without checking it. ${AUTH_FIX}`,
      );
    }
    if (claim?.kind !== ts.SyntaxKind.UnknownKeyword) claims.push(call);
  }

  function retiredListType(node, name) {
    if (
      file.startsWith("apps/highscore/src/games/") &&
      ["ListSummary", "ListItemsResponse"].includes(name)
    ) {
      fail(node, `Retired list score type ${name}. Use MyGame from @workshop/shared/games.`);
    }
  }

  visit(source);

  if (handBuiltPglite.has(file) && !buildsPglite) {
    notes.push(
      `${file} no longer builds PGlite. Remove it from handBuiltPglite in scripts/check-architecture.mjs.`,
    );
  }

  const ceiling = claimCeilings.get(file) ?? 0;
  for (const call of claims.slice(ceiling)) {
    fail(
      call,
      `${file} allows ${ceiling} unchecked apiRequest response${ceiling === 1 ? "" : "s"}. Use apiRequestParsed with a schema, or apiRequest<unknown> and a type guard.`,
    );
  }
  if (claims.length < ceiling) {
    notes.push(
      `${file} has ${claims.length} unchecked apiRequest responses. Lower its ceiling in scripts/check-architecture.mjs from ${ceiling} to ${claims.length}.`,
    );
  }
  return { errors, notes };
}

export function checkSource(file, text) {
  return inspectSource(file, text).errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = globSync([
    "apps/*/{app,src,functions}/**/*.{ts,tsx}",
    "packages/*/src/**/*.{ts,tsx}",
    "functions/**/*.ts",
  ]);
  if (!files.length) throw new Error("Run check-architecture from the repository root.");
  for (const file of files) {
    const { errors, notes } = inspectSource(file.replaceAll("\\", "/"), readFileSync(file, "utf8"));
    for (const issue of errors) console.error(issue);
    for (const note of notes) console.log(`note: ${note}`);
    if (errors.length) process.exitCode = 1;
  }
  console.log(`Checked workspace boundaries in ${files.length} files.`);
}
