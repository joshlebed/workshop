// Inspect TypeScript syntax so comments, formatting and aliased imports don't
// change the outcome. Run from the repo root, including CI's gitless tarball.
import { globSync, readFileSync } from "node:fs";
import { posix as path } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const workspaces = new Map(
  globSync("{apps,packages}/*/package.json").map((file) => [
    JSON.parse(readFileSync(file, "utf8")).name,
    path.dirname(file.replaceAll("\\", "/")),
  ]),
);

function destination(file, specifier) {
  if (specifier.startsWith(".")) return path.join(path.dirname(file), specifier);
  for (const [name, root] of workspaces) {
    if (specifier === name || specifier.startsWith(`${name}/`)) return root;
  }
  return specifier;
}

const authFiles = new Set([
  "apps/workshop/src/hooks/useAuth.tsx",
  "apps/highscore/src/hooks/useAuth.tsx",
  "packages/api-client/src/authBootstrap.ts",
  "packages/api-client/src/authSession.ts",
]);

// The only unchecked response in these modules is an ignored sign-out body.
function ignoredSignOut(call) {
  const [request] = call.arguments;
  return (
    !call.typeArguments &&
    ts.isAwaitExpression(call.parent) &&
    ts.isExpressionStatement(call.parent.parent) &&
    request &&
    ts.isObjectLiteralExpression(request) &&
    request.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.name.getText() === "path" &&
        ts.isStringLiteral(property.initializer) &&
        property.initializer.text === "/v1/auth/signout",
    )
  );
}

export function checkSource(file, text) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const errors = [];
  function fail(node, message) {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart());
    errors.push(`${file}:${line + 1} ${message}`);
  }
  const app = file.match(/^apps\/[^/]+\//)?.[0];
  const edge = file.match(/^(?:apps\/[^/]+\/)?functions\//)?.[0];
  const auth = authFiles.has(file);
  const unchecked = new Set(["apiRequest"]);

  function checkImport(node, specifier, typeOnly = false) {
    if (!specifier || !ts.isStringLiteralLike(specifier)) return;
    const to = destination(file, specifier.text);
    if (
      edge &&
      !typeOnly &&
      (/^(apps|packages)\//.test(to) || specifier.text.startsWith(".")) &&
      !to.startsWith(edge)
    ) {
      fail(
        node,
        "Keep Pages runtime helpers inside this functions/ tree. Use import type for contracts.",
      );
    } else if (!edge && to.startsWith("apps/") && !(app && to.startsWith(app))) {
      fail(node, "Move reusable code to packages/ instead of importing another app's source.");
    }
  }

  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const clause = ts.isImportDeclaration(node) ? node.importClause : node;
      const bindings = ts.isImportDeclaration(node) ? clause?.namedBindings : node.exportClause;
      const names = bindings?.elements;
      checkImport(
        node,
        node.moduleSpecifier,
        clause?.isTypeOnly ||
          (!clause?.name && names?.length && names.every((part) => part.isTypeOnly)),
      );
      for (const part of names ?? []) {
        const name = (part.propertyName ?? part.name).text;
        if (name === "apiRequest") unchecked.add(part.name.text);
        if (
          file.startsWith("apps/highscore/src/games/") &&
          ["ListSummary", "ListItemsResponse"].includes(name)
        ) {
          fail(part, `Retired list score type ${name}. Use MyGame from @workshop/shared/games.`);
        }
      }
    } else if (ts.isCallExpression(node)) {
      const fn = node.expression;
      if (
        fn.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(fn) && fn.text === "require")
      ) {
        checkImport(node, node.arguments[0]);
      }
      const name = ts.isIdentifier(fn) ? fn.text : fn.name?.text;
      if (auth && unchecked.has(name) && !ignoredSignOut(node)) {
        fail(node, "Use apiRequestParsed with a schema from @workshop/shared/auth.");
      }
    } else if (
      auth &&
      (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node)) &&
      ["unknown", "AuthResponse", "Me", "User"].includes(node.type.getText())
    ) {
      fail(node, "Validate the response with an auth schema before storing it.");
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = globSync([
    "apps/*/{app,src,functions}/**/*.{ts,tsx}",
    "packages/*/src/**/*.{ts,tsx}",
    "functions/**/*.ts",
  ]);
  if (!files.length) throw new Error("Run check-architecture from the repository root.");
  for (const file of files) {
    const issues = checkSource(file.replaceAll("\\", "/"), readFileSync(file, "utf8"));
    for (const issue of issues) console.error(issue);
    if (issues.length) process.exitCode = 1;
  }
  console.log(`Checked workspace boundaries in ${files.length} files.`);
}
