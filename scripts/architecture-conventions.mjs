// Conventions that used to be prose in the area guides, run by
// check-architecture.mjs. Each rule names its fix at the offending line and
// has a failing fixture in check-architecture.test.mjs. Keep a rule here only
// while it has no false positives: an exception belongs in the named list
// beside the rule, with its reason.
import ts from "typescript";

const HIGHSCORE = /^apps\/highscore\/(?:app|src)\//;
const NATIVE_UI = /^(?:apps\/(?:workshop|highscore)\/(?:app|src)|packages\/ui\/src)\//;
const BACKEND = /^apps\/backend\/src\//;
const TEST = /\.test\.[jt]sx?$/;

// Files that draw something other than HighScore's own 4px bezels.
const ownCorners = new Set([
  "apps/highscore/src/theme/Avatar.tsx", // a circle
  "apps/highscore/src/components/AppleSignInButton/impl.tsx", // Apple's button
  "apps/highscore/src/components/AppleSignInButton/impl.web.tsx",
  "apps/highscore/src/admin/PushPanel.tsx", // a mock of the iOS banner
  "apps/highscore/src/admin/PlayTimePanel.tsx", // chart marks 2 to 8px wide
  "apps/highscore/src/admin/graph/canvasControls.tsx", // web-only graph canvas
  "apps/highscore/src/games/screens/HeadToHead.tsx", // 12px form cells
  "apps/highscore/src/clipboard/ExperimentSheet.tsx", // a ring on a screenshot
]);
const RADIUS =
  /^border(?:(?:Top|Bottom)(?:Left|Right|Start|End)|(?:Start|End)(?:Start|End))?Radius$/;

// Space Grotesk registers each weight as its own family.
const ownWeights = new Set([
  "apps/highscore/src/components/AppleSignInButton/impl.web.tsx", // Apple's system font
]);

// An emoji glyph is about 1.3 times its font size, and `Text` defaults to a
// 22px line box that iOS clips to.
const GLYPH_MIN = 18;

const friendshipWriters = new Set([
  "apps/backend/src/lib/friends.ts",
  "apps/backend/src/lib/devSeed.ts",
]);

// The functions that turn a global games flag into the mode for one user.
const modeReaders = new Map([
  ["gameCodeParsing", "codeParsingModeFor(userId)"],
  ["gameRecognition", "recognitionModeFor(userId)"],
  ["gameTeach", "teachModeFor(userId)"],
]);
const modeOwners = new Set([
  "apps/backend/src/lib/config.ts",
  "apps/backend/src/lib/gameCodeService.ts",
  "apps/backend/src/lib/gameRecognitionService.ts",
  "apps/backend/src/lib/teach/gate.ts",
]);

const nameOf = (property) => {
  const name = property.name;
  return name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) ? name.text : undefined;
};

/** True when `node` only names a property, so it reads no variable. */
function isPropertyName(node) {
  const { parent } = node;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node)
  );
}

/** Names a function's parameters bind, so a shadowed `db` is not the outer one. */
function parameterNames(fn) {
  const names = new Set();
  const add = (binding) => {
    if (ts.isIdentifier(binding)) names.add(binding.text);
    else for (const part of binding.elements) if (part.name) add(part.name);
  };
  for (const parameter of fn.parameters) add(parameter.name);
  return names;
}

/** Reads of the outer connection inside a `db.transaction(async (tx) => …)` body. */
function outerConnectionReads(call) {
  const target = call.expression;
  if (!ts.isPropertyAccessExpression(target) || target.name.text !== "transaction") return [];
  const callback = call.arguments[0];
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return [];
  const outer = ts.isIdentifier(target.expression) ? target.expression.text : undefined;
  const reads = [];
  (function walk(node, shadowed) {
    let hidden = shadowed;
    if (ts.isFunctionLike(node) && parameterNames(node).has(outer)) hidden = true;
    if (ts.isCallExpression(node) && node.expression.getText() === "getDb") reads.push(node);
    else if (ts.isIdentifier(node) && node.text === outer && !hidden && !isPropertyName(node)) {
      reads.push(node);
    }
    ts.forEachChild(node, (child) => walk(child, hidden));
  })(callback, false);
  return reads;
}

/** Reports every broken convention in one parsed file through `fail(node, message)`. */
export function checkConventions(file, source, fail) {
  const test = TEST.test(file);
  const highscore = HIGHSCORE.test(file) && !test;
  const web = /\.web\.tsx?$/.test(file);
  const nativeUi = NATIVE_UI.test(file) && !test;
  const backend = BACKEND.test(file) && !test;
  if (!highscore && !nativeUi && !backend) return;

  function checkStyle(property) {
    const key = nameOf(property);
    const value = property.initializer;
    const literal = ts.isNumericLiteral(value) ? Number(value.text) : undefined;
    if (highscore && literal && RADIUS.test(key) && !ownCorners.has(file)) {
      fail(property, "HighScore corners are 4px everywhere. Use tokens.radius from @/theme.");
    }
    if (
      highscore &&
      key === "fontWeight" &&
      !file.startsWith("apps/highscore/src/theme/") &&
      !ownWeights.has(file)
    ) {
      fail(
        property,
        'fontWeight makes the browser fake a bold, because each Space Grotesk weight is its own family. Use a Text variant or spread bodyType("bold") from @/theme.',
      );
    }
    if (nativeUi && !web && key === "fontSize" && literal >= GLYPH_MIN) {
      const siblings = property.parent.properties;
      if (!siblings.some((part) => nameOf(part) === "lineHeight")) {
        fail(
          property,
          `iOS clips text to the inherited 22px line box. Set lineHeight beside fontSize: ${literal} (about ${Math.ceil(literal * 1.3)}).`,
        );
      }
    }
  }

  function checkBackendCall(call) {
    for (const read of outerConnectionReads(call)) {
      fail(
        read,
        "Use the transaction's own handle here. Each Lambda has one connection, so a second one inside the transaction waits on itself.",
      );
    }
    const fn = call.expression;
    if (!ts.isPropertyAccessExpression(fn)) return;
    if (
      ["insert", "update", "delete"].includes(fn.name.text) &&
      call.arguments[0]?.getText() === "friendships" &&
      !friendshipWriters.has(file)
    ) {
      fail(
        call,
        "lib/friends.ts is the only writer of friendships. It keeps user_low < user_high and records milestones.",
      );
    }
    if (fn.expression.getText() === "logger") {
      for (const argument of call.arguments) {
        if (!ts.isObjectLiteralExpression(argument)) continue;
        for (const property of argument.properties) {
          if (
            ts.isPropertyAssignment(property) &&
            nameOf(property) === "error" &&
            ts.isPropertyAccessExpression(property.initializer) &&
            property.initializer.name.text === "message"
          ) {
            fail(property, "Log the whole error, not its message, so the stack survives.");
          }
        }
      }
    }
  }

  (function visit(node) {
    if (nativeUi && ts.isPropertyAssignment(node)) checkStyle(node);
    if (backend && ts.isCallExpression(node)) checkBackendCall(node);
    if (
      backend &&
      ts.isPropertyAccessExpression(node) &&
      modeReaders.has(node.name.text) &&
      !modeOwners.has(file) &&
      /^(?:getConfig\(\)|config)$/.test(node.expression.getText())
    ) {
      fail(
        node,
        `Beta accounts override this flag. Use ${modeReaders.get(node.name.text)} for the user in the request.`,
      );
    }
    if (
      nativeUi &&
      ts.isCallExpression(node) &&
      /(?:^|\.)createAnimatedComponent$/.test(node.expression.getText()) &&
      node.arguments[0]?.getText() === "Pressable"
    ) {
      fail(
        node,
        "Pressable re-resolves its style on every render and drops the animation. Wrap a plain Pressable in an Animated.View.",
      );
    }
    if (
      nativeUi &&
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText() === "Animated.Text"
    ) {
      fail(
        node,
        highscore
          ? "Animated.Text ignores the theme's type. Animate a View around Text from @/theme."
          : "Animated.Text drops variant and tone. Use AnimatedText from @workshop/ui.",
      );
    }
    ts.forEachChild(node, visit);
  })(source);
}
