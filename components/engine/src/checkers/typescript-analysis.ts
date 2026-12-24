import ts from "typescript";
import { extname } from "node:path";
import { metricKey, type FileStructureFacts, type StructuralAnalysis } from "./source-units.ts";

export class SourceSyntaxError extends Error {
  readonly line: number;
  constructor(message: string, line: number) {
    super(message);
    this.name = "SourceSyntaxError";
    this.line = line;
  }
}

function isSameDirectorySpecifier(specifier: string): boolean {
  return specifier.startsWith("./") && !specifier.slice(2).includes("/");
}

function functionMetrics(body: ts.Node | undefined): readonly [number, number, number] {
  if (!body) return [1, 0, 0];
  let cyclomatic = 1, cognitive = 0, maxNesting = 0;
  const visit = (node: ts.Node, depth: number, isElseIf = false): void => {
    let nextDepth = depth;
    if (ts.isIfStatement(node)) {
      cyclomatic++;
      if (isElseIf) {
        cognitive += 1;
        nextDepth = depth;
        maxNesting = Math.max(maxNesting, Math.max(depth, 1));
      } else {
        cognitive += 1 + depth;
        nextDepth = depth + 1;
        maxNesting = Math.max(maxNesting, nextDepth);
      }
      visit(node.expression, nextDepth, false);
      visit(node.thenStatement, nextDepth, false);
      if (node.elseStatement) {
        if (ts.isIfStatement(node.elseStatement)) visit(node.elseStatement, nextDepth, true);
        else visit(node.elseStatement, nextDepth, false);
      }
      return;
    }
    if (ts.isForStatement(node) || ts.isForInStatement(node) || ts.isForOfStatement(node) ||
        ts.isWhileStatement(node) || ts.isDoStatement(node) || ts.isCatchClause(node) || ts.isConditionalExpression(node)) {
      cyclomatic++;
      cognitive += 1 + depth;
      nextDepth = depth + 1;
      maxNesting = Math.max(maxNesting, nextDepth);
    } else if (ts.isSwitchStatement(node)) {
      cognitive += 1 + depth;
      nextDepth = depth + 1;
      maxNesting = Math.max(maxNesting, nextDepth);
    } else if (ts.isCaseClause(node)) {
      cyclomatic++;
    } else if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
        cyclomatic++;
        cognitive++;
      }
    }
    ts.forEachChild(node, child => {
      if (ts.isFunctionLike(child)) return;
      visit(child, nextDepth, false);
    });
  };
  visit(body, 0);
  return [cyclomatic, cognitive, maxNesting];
}

function handleTypeScriptImport(
  node: ts.Node,
  recordImport: (specifier: string, symbols: string[]) => void,
): boolean {
  if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
    const syms: string[] = [];
    const clause = node.importClause;
    if (clause?.name) syms.push(clause.name.text);
    if (clause?.namedBindings) {
      if (ts.isNamespaceImport(clause.namedBindings)) syms.push(clause.namedBindings.name.text);
      else for (const el of clause.namedBindings.elements) syms.push(el.name.text);
    }
    recordImport(node.moduleSpecifier.text, syms);
    return true;
  }
  if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
    recordImport(node.moduleSpecifier.text, []);
    return true;
  }
  if (ts.isCallExpression(node) && node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) {
      recordImport(node.arguments[0].text, []);
    }
  }
  return false;
}

function isTsDeclarationName(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (!parent) return false;
  return (ts.isVariableDeclaration(parent) || ts.isParameter(parent) || ts.isFunctionDeclaration(parent) ||
    ts.isMethodDeclaration(parent) || ts.isClassDeclaration(parent) || ts.isInterfaceDeclaration(parent) ||
    ts.isTypeAliasDeclaration(parent) || ts.isEnumDeclaration(parent) || ts.isPropertyDeclaration(parent) ||
    ts.isPropertySignature(parent)) && parent.name === node;
}

function tsCallableInfo(node: ts.Node, file: ts.SourceFile, scope: string[], start: number, col: number): { kind: "type" | "function"; name: string; anonymous: boolean } | null {
  if (ts.isClassDeclaration(node) || ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)) {
    const name = node.name ? node.name.getText(file) : "<anonymous>";
    return { kind: "type", name, anonymous: false };
  }
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node) ||
      ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    const name = "name" in node && node.name ? (node.name as ts.Node).getText(file) :
      ts.isConstructorDeclaration(node) ? "constructor" : "<anonymous>";
    return { kind: "function", name, anonymous: false };
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
    const parent = node.parent;
    const assigned = (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) &&
      ts.isIdentifier(parent.name) ? parent.name.text : null;
    if (assigned && scope.length <= 1) return { kind: "function", name: assigned, anonymous: false };
    const tag = ts.isArrowFunction(node) ? "arrow" : "fn";
    return { kind: "function", name: assigned ?? `<${tag}@${start}:${col}>`, anonymous: true };
  }
  return null;
}

/** Parse the captured source, never a later working-tree image or host compiler installation. */
export function analyzeTypeScript(path: string, source: string): StructuralAnalysis {
  const suffix = extname(path).toLowerCase();
  const kind = suffix === ".tsx" ? ts.ScriptKind.TSX : suffix === ".jsx" ? ts.ScriptKind.JSX :
    [".js", ".mjs", ".cjs"].includes(suffix) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  const diagnostics = (file as ts.SourceFile & { parseDiagnostics: readonly ts.DiagnosticWithLocation[] }).parseDiagnostics;
  const diagnostic = diagnostics[0];
  if (diagnostic) throw new SourceSyntaxError(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
    file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1);
  const externalModules = new Set<string>(), relativeImports = new Set<string>();
  const importedSymbolModules = new Map<string, string>(), unscopedExternalModules = new Set<string>();
  const declaredSymbols = new Set<string>(), lineIdentSets = new Map<number, Set<string>>();
  let topLevelTypeCount = 0;

  const analysis: StructuralAnalysis = {
    extents: [],
    metrics: new Map(),
    capabilities: new Set(["type-extents", "function-extents", "cyclomatic-complexity", "cognitive-complexity", "nesting-depth"]),
  };

  const recordImport = (specifier: string, symbols: string[]) => {
    if (!specifier) return;
    if (isSameDirectorySpecifier(specifier)) { relativeImports.add(specifier); return; }
    externalModules.add(specifier);
    if (symbols.length) for (const sym of symbols) importedSymbolModules.set(sym, specifier);
    else unscopedExternalModules.add(specifier);
  };

  function visit(node: ts.Node, scope: string[]): void {
    if (handleTypeScriptImport(node, recordImport)) return;
    if (ts.isIdentifier(node) && node.text.length >= 2 && !isTsDeclarationName(node)) {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      let set = lineIdentSets.get(line);
      if (!set) { set = new Set(); lineIdentSets.set(line, set); }
      set.add(node.text);
    }
    const pos = file.getLineAndCharacterOfPosition(node.getStart(file));
    const start = pos.line + 1, col = pos.character;
    const info = tsCallableInfo(node, file, scope, start, col);
    let nextScope = scope;
    if (info) {
      if (scope.length === 0) {
        if (info.kind === "type") topLevelTypeCount++;
        if (!info.anonymous && info.name !== "<anonymous>" && info.name !== "constructor") declaredSymbols.add(info.name);
      }
      nextScope = [...scope, info.name];
      const qualified = nextScope.join(".");
      const end = file.getLineAndCharacterOfPosition(node.end).line + 1;
      analysis.extents.push({
        kind: info.kind, name: qualified, start, end, column: col,
        ...(info.anonymous ? { anonymous: true } : {}),
      });
      if (info.kind === "function") {
        const body = "body" in node ? (node as ts.FunctionLikeDeclaration).body : undefined;
        analysis.metrics.set(metricKey(qualified, start, col), functionMetrics(body));
      }
    }
    ts.forEachChild(node, child => visit(child, nextScope));
  }
  visit(file, []);

  const lineIdentifiers = new Map<number, readonly string[]>();
  for (const [line, set] of lineIdentSets) lineIdentifiers.set(line, [...set]);
  analysis.structure = {
    packageName: null, implicitSiblingScope: false,
    externalModules: [...externalModules].sort(), relativeImports: [...relativeImports].sort(),
    importedSymbolModules, unscopedExternalModules: [...unscopedExternalModules].sort(),
    declaredSymbols: [...declaredSymbols].sort(), topLevelTypeCount, lineIdentifiers,
  };
  return analysis;
}
