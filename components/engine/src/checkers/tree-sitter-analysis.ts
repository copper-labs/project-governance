/** Bundled SHA-256-verified WASM tree-sitter structural, complexity, and coupling extraction for Kotlin, Java, Swift, Dart, and Rust. */
import { extname } from "node:path";
import { Parser, type Node } from "web-tree-sitter";
import { loadVerifiedGrammarResult } from "../context-syntax.ts";
import { SourceSyntaxError } from "./typescript-analysis.ts";
import {
  metricKey,
  StructuralAnalysisIncompleteError,
  type FileStructureFacts,
  type SourceExtent,
  type StructuralAnalysis,
} from "./source-units.ts";

export interface TreeSitterAnalysis extends StructuralAnalysis {
  adapter: string;
  language: string;
}

const LANGUAGE_BY_EXT: Readonly<Record<string, string>> = {
  ".kt": "kotlin", ".kts": "kotlin", ".java": "java", ".swift": "swift", ".dart": "dart", ".rs": "rust",
};

const TYPE_NODES: Readonly<Record<string, ReadonlySet<string>>> = {
  kotlin: new Set(["class_declaration", "object_declaration"]),
  java: new Set(["class_declaration", "interface_declaration", "enum_declaration", "record_declaration", "annotation_type_declaration"]),
  swift: new Set(["class_declaration", "protocol_declaration"]),
  dart: new Set(["class_definition", "mixin_declaration", "enum_declaration", "extension_declaration", "extension_type_declaration"]),
  rust: new Set(["struct_item", "enum_item", "trait_item", "impl_item"]),
};

const FUNCTION_NODES: Readonly<Record<string, ReadonlySet<string>>> = {
  kotlin: new Set(["function_declaration", "secondary_constructor"]),
  java: new Set(["method_declaration", "constructor_declaration"]),
  swift: new Set(["function_declaration", "init_declaration"]),
  dart: new Set(["function_signature", "method_signature", "constructor_signature", "factory_constructor_signature", "constant_constructor_signature", "getter_signature", "setter_signature", "operator_signature"]),
  rust: new Set(["function_item"]),
};

const CLOSURE_NODES: Readonly<Record<string, ReadonlySet<string>>> = {
  kotlin: new Set(["lambda_literal", "anonymous_function"]),
  java: new Set(["lambda_expression"]),
  swift: new Set(["lambda_literal"]),
  dart: new Set(["function_expression"]),
  rust: new Set(["closure_expression"]),
};

const NESTED_FUNCTION_BARRIERS = new Set([
  "function_declaration", "secondary_constructor", "lambda_literal", "anonymous_function",
  "method_declaration", "constructor_declaration", "lambda_expression",
  "init_declaration", "closure_expression",
  "function_expression", "function_signature", "method_signature", "function_item",
]);

const CONTROL_NODES: Readonly<Record<string, ReadonlySet<string>>> = {
  kotlin: new Set(["if_expression", "when_expression", "for_statement", "while_statement", "do_while_statement", "catch_block"]),
  java: new Set(["if_statement", "for_statement", "enhanced_for_statement", "while_statement", "do_statement", "switch_expression", "switch_statement", "catch_clause", "ternary_expression"]),
  swift: new Set(["if_statement", "guard_statement", "for_statement", "while_statement", "repeat_while_statement", "switch_statement", "catch_block", "ternary_expression"]),
  dart: new Set(["if_statement", "for_statement", "while_statement", "do_statement", "switch_statement", "switch_expression", "catch_clause", "conditional_expression"]),
  rust: new Set(["if_expression", "for_expression", "while_expression", "loop_expression", "match_expression"]),
};

const BRANCH_CASE_NODES: Readonly<Record<string, ReadonlySet<string>>> = {
  kotlin: new Set(["when_entry"]),
  java: new Set(["switch_block_statement_group", "switch_rule"]),
  swift: new Set(["switch_entry"]),
  dart: new Set(["switch_statement_case", "switch_expression_case"]),
  rust: new Set(["match_arm"]),
};

const BOOL_OPERATOR_NODES = new Set([
  "conjunction_expression", "disjunction_expression", "elvis_expression",
  "logical_and_expression", "logical_or_expression", "if_null_expression",
]);

const SKIP_IDENT_PARENTS = new Set([
  "package_header", "package_declaration", "import_list", "import_header",
  "import_declaration", "import_or_export", "use_declaration",
  "line_comment", "multiline_comment", "block_comment", "comment",
  "string_literal", "line_string_literal", "multi_line_string_literal", "character_literal",
]);

const IDENT_TYPES = new Set(["simple_identifier", "type_identifier", "identifier"]);
const MAX_WALK_NODES = 300_000;
const endLine = (node: Node): number => Math.max(node.startPosition.row + 1, node.endPosition.row + (node.endPosition.column ? 1 : 0));

function isSwiftExtension(node: Node, language: string): boolean {
  return language === "swift" && node.type === "class_declaration" && node.children.some(c => !c.isNamed && c.text === "extension");
}

function isPrivateDeclaration(node: Node, language: string): boolean {
  if (language === "kotlin" || language === "java" || language === "swift") {
    const modifiers = node.namedChildren.find(child => child.type === "modifiers");
    if (modifiers && /\b(?:private|fileprivate)\b/u.test(modifiers.text)) return true;
    const directVis = node.namedChildren.find(child => child.type === "visibility_modifier");
    if (directVis && /\b(?:private|fileprivate)\b/u.test(directVis.text)) return true;
    return false;
  }
  if (language === "dart") {
    const name = declarationName(node, language);
    return Boolean(name && name.startsWith("_"));
  }
  if (language === "rust") {
    return !node.namedChildren.find(child => child.type === "visibility_modifier");
  }
  return false;
}

function declarationName(node: Node, language: string): string | undefined {
  if (language === "kotlin") {
    if (node.type === "secondary_constructor") return "constructor";
    if (node.type === "function_declaration") return node.namedChildren.find(c => c.type === "simple_identifier")?.text;
    if (node.type === "property_declaration") return node.namedChildren.find(c => c.type === "variable_declaration")?.namedChildren.find(c => c.type === "simple_identifier")?.text;
    return node.namedChildren.find(c => c.type === "type_identifier")?.text;
  }
  if (language === "java") {
    return node.childForFieldName("name")?.text ?? node.namedChildren.find(c => c.type === "identifier")?.text;
  }
  if (language === "swift") {
    if (node.type === "init_declaration") return "init";
    if (node.type === "property_declaration") {
      return node.childForFieldName("name")?.namedChildren.find(c => c.type === "simple_identifier")?.text;
    }
    const nameNode = node.childForFieldName("name");
    if (nameNode) {
      if (nameNode.type === "user_type") return nameNode.namedChildren.find(c => c.type === "type_identifier")?.text ?? nameNode.text;
      return nameNode.text;
    }
    return node.namedChildren.find(c => c.type === "type_identifier" || c.type === "simple_identifier")?.text;
  }
  if (language === "dart") {
    if (node.type === "method_signature") {
      const inner = node.namedChildren.find(c => FUNCTION_NODES.dart!.has(c.type));
      return inner ? declarationName(inner, language) : undefined;
    }
    if (node.type.endsWith("constructor_signature")) return node.namedChildren.filter(c => c.type === "identifier").map(c => c.text).join(".") || "constructor";
    if (node.type === "operator_signature") return "operator";
    return node.childForFieldName("name")?.text ?? node.namedChildren.find(c => c.type === "identifier")?.text;
  }
  if (language === "rust") {
    if (node.type === "impl_item") return node.childForFieldName("type")?.text;
    return node.childForFieldName("name")?.text ?? node.namedChildren.find(c => c.type === "type_identifier" || c.type === "identifier")?.text;
  }
  return undefined;
}

function normalizeJvmModule(rawImport: string): { module: string; symbol: string | null } {
  const cleaned = rawImport.replace(/^static\s+/u, "").replace(/\s+as\s+[A-Za-z_]\w*$/u, "").trim();
  if (!cleaned) return { module: "", symbol: null };
  if (cleaned.endsWith(".*")) return { module: cleaned.slice(0, -2), symbol: null };
  const parts = cleaned.split(".");
  if (parts.length <= 1) return { module: cleaned, symbol: null };
  const tail = parts.at(-1)!;
  return { module: parts.slice(0, -1).join("."), symbol: /^[A-Za-z_]/u.test(tail) ? tail : null };
}

function normalizeRustModule(rawUse: string): { module: string; sameDirSibling: boolean; symbol: string | null } {
  const cleaned = rawUse.trim().replace(/\s+as\s+[A-Za-z_]\w*$/u, "");
  const brace = cleaned.indexOf("::{");
  const base = brace >= 0 ? cleaned.slice(0, brace) : cleaned;
  const parts = base.split("::").filter(Boolean);
  if (parts.length <= 1) return { module: base, sameDirSibling: false, symbol: null };
  const tail = parts.at(-1)!;
  const symbol = brace < 0 && tail !== "*" ? tail : null;
  if (parts[0] === "self") {
    if (parts.length === 2 || (parts.length === 3 && brace < 0)) {
      return { module: parts[1]!, sameDirSibling: true, symbol };
    }
    return { module: brace >= 0 ? base : parts.slice(0, -1).join("::"), sameDirSibling: false, symbol };
  }
  return { module: brace >= 0 ? base : parts.slice(0, -1).join("::"), sameDirSibling: false, symbol };
}

function functionBodyNode(node: Node, language: string): Node | null {
  if (language === "dart") {
    if (node.type === "function_expression") return node.childForFieldName("body") ?? node.namedChildren.find(c => c.type === "function_expression_body") ?? null;
    if (node.type === "method_signature" || node.nextNamedSibling?.type === "function_body") {
      return node.nextNamedSibling?.type === "function_body" ? node.nextNamedSibling : null;
    }
    return null;
  }
  if (node.type === "lambda_literal") return node;
  return node.childForFieldName("body") ?? node.namedChildren.find(c => c.type === "function_body" || c.type === "block") ?? null;
}

function isElseIfAlternative(node: Node): boolean {
  if (node.type !== "if_statement" && node.type !== "if_expression") return false;
  const parent = node.parent;
  if (!parent) return false;
  if (parent.type === "else_clause" || parent.type === "if_statement" || parent.type === "if_expression") {
    const prev = node.previousSibling;
    return Boolean(prev && (prev.text === "else" || parent.type === "else_clause"));
  }
  if (parent.type === "control_structure_body" && parent.parent?.type === "if_expression") {
    const prev = parent.previousSibling;
    return Boolean(prev && prev.text === "else");
  }
  return false;
}

function isWildcardCase(node: Node, language: string): boolean {
  if (language === "dart" && node.type === "switch_expression_case") {
    const pat = node.firstNamedChild?.text.trim() ?? "";
    return pat === "_" || pat === "default";
  }
  const text = node.text.trimStart();
  return /^(?:else|default|_)\b/u.test(text);
}

function computeComplexity(body: Node | null, language: string): readonly [number, number, number] {
  if (!body) return [1, 0, 0];
  let cyclomatic = 1, cognitive = 0, maxNesting = 0;
  const controls = CONTROL_NODES[language]!;
  const cases = BRANCH_CASE_NODES[language]!;
  const visit = (node: Node, depth: number, isRoot: boolean): void => {
    let nextDepth = depth;
    if (!isRoot && NESTED_FUNCTION_BARRIERS.has(node.type)) return;
    if (controls.has(node.type)) {
      const isSwitch = node.type === "when_expression" || node.type === "switch_expression" ||
        node.type === "switch_statement" || node.type === "match_expression";
      if (!isSwitch) cyclomatic++;
      if (isElseIfAlternative(node)) {
        cognitive += 1;
        nextDepth = depth;
        maxNesting = Math.max(maxNesting, Math.max(depth, 1));
      } else {
        cognitive += 1 + depth;
        nextDepth = depth + 1;
        maxNesting = Math.max(maxNesting, nextDepth);
      }
    } else if (cases.has(node.type)) {
      if (!isWildcardCase(node, language)) cyclomatic++;
    } else if (BOOL_OPERATOR_NODES.has(node.type)) {
      cyclomatic++;
      cognitive++;
    } else if (node.type === "binary_expression") {
      const op = node.children.find(c => !c.isNamed && (c.text === "&&" || c.text === "||" || c.text === "??"));
      if (op) { cyclomatic++; cognitive++; }
    }
    for (const child of node.namedChildren) visit(child, nextDepth, false);
  };
  visit(body, 0, true);
  return [cyclomatic, cognitive, maxNesting];
}

interface TreeSitterDirectiveState {
  packageName: string | null;
  externalModules: Set<string>;
  relativeImports: Set<string>;
  importedSymbolModules: Map<string, string>;
  unscopedExternalModules: Set<string>;
}

function handlePackageOrImportNode(node: Node, language: string, state: TreeSitterDirectiveState): boolean {
  const type = node.type;
  if (language === "kotlin" && type === "package_header") {
    const id = node.namedChildren.find(c => c.type === "identifier")?.text;
    if (id) state.packageName = id;
    return true;
  }
  if (language === "java" && type === "package_declaration") {
    const id = node.namedChildren.find(c => c.type === "scoped_identifier" || c.type === "identifier")?.text;
    if (id) state.packageName = id;
    return true;
  }
  if ((language === "kotlin" && type === "import_header") || (language === "java" && type === "import_declaration")) {
    const raw = node.text.replace(/^import\s+/u, "").replace(/;$/u, "").trim();
    const { module, symbol } = normalizeJvmModule(raw);
    if (module && module !== state.packageName) {
      state.externalModules.add(module);
      if (symbol) state.importedSymbolModules.set(symbol, module);
      else state.unscopedExternalModules.add(module);
    }
    return true;
  }
  if (language === "swift" && type === "import_declaration") {
    const id = node.namedChildren.find(c => c.type === "identifier")?.text;
    if (id) { state.externalModules.add(id); state.unscopedExternalModules.add(id); }
    return true;
  }
  if (language === "dart" && (type === "import_or_export" || type === "part_directive" || type === "part_of_directive")) {
    const uri = node.descendantsOfType("uri")[0]?.namedChildren.find(c => c.type === "string_literal")?.text.match(/^r?(['"])([\s\S]*)\1$/u)?.[2];
    if (uri) {
      const normalized = uri.startsWith("./") ? uri.slice(2) : uri;
      if (uri.startsWith("dart:") || uri.startsWith("package:") || normalized.includes("/")) {
        state.externalModules.add(uri);
        state.unscopedExternalModules.add(uri);
      } else {
        state.relativeImports.add(uri);
      }
    }
    return true;
  }
  if (language === "rust" && type === "use_declaration") {
    const arg = node.childForFieldName("argument")?.text;
    if (arg) {
      const parsed = normalizeRustModule(arg);
      if (parsed.sameDirSibling) state.relativeImports.add(parsed.module);
      else if (parsed.module) {
        state.externalModules.add(parsed.module);
        if (parsed.symbol) state.importedSymbolModules.set(parsed.symbol, parsed.module);
        else state.unscopedExternalModules.add(parsed.module);
      }
    }
    return true;
  }
  if (language === "rust" && type === "mod_item" && !node.childForFieldName("body")) {
    const modName = node.childForFieldName("name")?.text;
    if (modName) state.relativeImports.add(modName);
    return true;
  }
  return false;
}

/** Identify whether an identifier AST node is a declaration/binding name rather than a symbol reference. */
function isDeclarationNameIdent(node: Node, language: string): boolean {
  const parent = node.parent;
  if (!parent) return false;
  if (parent.childForFieldName("name")?.id === node.id) {
    return ["class_declaration", "interface_declaration", "enum_declaration", "record_declaration",
      "annotation_type_declaration", "method_declaration", "constructor_declaration", "variable_declarator",
      "formal_parameter", "catch_formal_parameter", "function_declaration", "protocol_declaration",
      "function_signature", "initialized_variable_definition", "function_item", "struct_item",
      "enum_item", "trait_item"].includes(parent.type);
  }
  if (language === "kotlin") {
    if (parent.type === "variable_declaration" || parent.type === "parameter") return parent.firstNamedChild?.id === node.id;
    if ((parent.type === "class_declaration" || parent.type === "object_declaration") && node.type === "type_identifier") return true;
    if (parent.type === "function_declaration" && node.type === "simple_identifier") return true;
  }
  if (language === "swift" && parent.type === "pattern" && parent.childForFieldName("bound_identifier")?.id === node.id) return true;
  if (language === "rust" && (parent.type === "let_declaration" || parent.type === "parameter") && parent.childForFieldName("pattern")?.id === node.id) return true;
  return false;
}

/** Collect local variable / parameter bindings declared inside a callable scope to prevent shadowing false positives. */
function collectLocalBindings(node: Node, language: string, out: Set<string>): void {
  const type = node.type;
  if (language === "java" && (type === "formal_parameter" || type === "variable_declarator" || type === "catch_formal_parameter")) {
    const name = node.childForFieldName("name")?.text;
    if (name) out.add(name);
  } else if (language === "kotlin" && (type === "parameter" || type === "variable_declaration")) {
    const name = node.namedChildren.find(c => c.type === "simple_identifier")?.text;
    if (name) out.add(name);
  } else if (language === "swift") {
    if (type === "pattern") {
      const bound = node.childForFieldName("bound_identifier")?.text;
      if (bound) out.add(bound);
    } else if (type === "parameter") {
      const idents = node.namedChildren.filter(c => c.type === "simple_identifier");
      const name = idents.at(-1)?.text;
      if (name) out.add(name);
    }
  } else if (language === "dart" && (type === "formal_parameter" || type === "initialized_variable_definition")) {
    const name = node.childForFieldName("name")?.text;
    if (name) out.add(name);
  } else if (language === "rust" && (type === "let_declaration" || type === "parameter")) {
    const pat = node.childForFieldName("pattern");
    if (pat?.type === "identifier") out.add(pat.text);
  }
}

interface WalkCollector {
  language: string;
  path: string;
  extents: SourceExtent[];
  metrics: Map<string, readonly [number, number, number]>;
  directives: TreeSitterDirectiveState;
  declaredSymbols: Set<string>;
  lineIdentSets: Map<number, Set<string>>;
  topLevelTypeCount: number;
  visited: number;
}

function recordDeclarationAndScope(
  node: Node,
  collector: WalkCollector,
  scope: string[],
  topLevel: boolean,
  locals: Set<string>,
): { scope: string[]; topLevel: boolean; locals: Set<string> } {
  const { language } = collector, type = node.type;
  const typeKinds = TYPE_NODES[language]!, fnKinds = FUNCTION_NODES[language]!, closureKinds = CLOSURE_NODES[language]!;
  const swiftExt = isSwiftExtension(node, language);

  if (topLevel && !swiftExt && !isPrivateDeclaration(node, language)) {
    if (typeKinds.has(type) || fnKinds.has(type) ||
        (language === "kotlin" && (type === "property_declaration" || type === "type_alias")) ||
        (language === "swift" && (type === "property_declaration" || type === "typealias_declaration"))) {
      const sym = declarationName(node, language);
      if (sym && sym !== "constructor" && sym !== "init" && sym !== "operator") collector.declaredSymbols.add(sym);
    }
  }
  if (typeKinds.has(type)) {
    const name = declarationName(node, language) ?? "<anonymous>";
    if (topLevel && type !== "impl_item" && !swiftExt) collector.topLevelTypeCount++;
    const nextScope = [...scope, name];
    if (type !== "impl_item" && !swiftExt) {
      collector.extents.push({ kind: "type", name: nextScope.join("."), start: node.startPosition.row + 1, end: endLine(node), column: node.startPosition.column });
    }
    return { scope: nextScope, topLevel: false, locals };
  }
  if (fnKinds.has(type) && !(language === "dart" && type !== "method_signature" && node.parent?.type === "method_signature")) {
    const name = declarationName(node, language) ?? "<anonymous>";
    const body = functionBodyNode(node, language);
    const start = node.startPosition.row + 1, col = node.startPosition.column;
    const qualified = [...scope, name].join(".");
    collector.extents.push({ kind: "function", name: qualified, start, end: body ? endLine(body) : endLine(node), column: col });
    collector.metrics.set(metricKey(qualified, start, col), computeComplexity(body, language));
    return { scope: [...scope, name], topLevel: false, locals: new Set(locals) };
  }
  if (closureKinds.has(type)) {
    const start = node.startPosition.row + 1, col = node.startPosition.column;
    const body = functionBodyNode(node, language);
    const tag = `<closure@${start}:${col}>`, qualified = [...scope, tag].join(".");
    collector.extents.push({ kind: "function", name: qualified, start, end: body ? endLine(body) : endLine(node), column: col, anonymous: true });
    collector.metrics.set(metricKey(qualified, start, col), computeComplexity(body, language));
    return { scope: [...scope, tag], topLevel: false, locals: new Set(locals) };
  }
  return { scope, topLevel, locals };
}

const LEXICAL_SCOPE_BLOCKS = new Set([
  "block", "statements", "control_structure_body", "for_statement", "enhanced_for_statement",
  "for_expression", "catch_clause", "catch_block", "if_statement", "if_expression",
]);

function extractStructureAndExtents(root: Node, language: string, path: string): { extents: SourceExtent[]; metrics: Map<string, readonly [number, number, number]>; structure: FileStructureFacts } {
  const collector: WalkCollector = {
    language, path, extents: [], metrics: new Map(),
    directives: { packageName: null, externalModules: new Set(), relativeImports: new Set(), importedSymbolModules: new Map(), unscopedExternalModules: new Set() },
    declaredSymbols: new Set(), lineIdentSets: new Map(), topLevelTypeCount: 0, visited: 0,
  };

  const walk = (node: Node, scope: string[], skipIdents: boolean, topLevel: boolean, locals: Set<string>): void => {
    if (++collector.visited > MAX_WALK_NODES) {
      throw new StructuralAnalysisIncompleteError(`AST traversal budget (${MAX_WALK_NODES} nodes) exceeded while analyzing ${path}`);
    }
    if (handlePackageOrImportNode(node, language, collector.directives)) return;
    const type = node.type;
    const activeLocals = !topLevel && LEXICAL_SCOPE_BLOCKS.has(type) ? new Set(locals) : locals;
    if (!topLevel) collectLocalBindings(node, language, activeLocals);
    const nextSkip = skipIdents || SKIP_IDENT_PARENTS.has(type);
    if (!nextSkip && IDENT_TYPES.has(type) && !isDeclarationNameIdent(node, language) && node.text.length >= 2 && !activeLocals.has(node.text)) {
      const line = node.startPosition.row + 1;
      let set = collector.lineIdentSets.get(line);
      if (!set) { set = new Set(); collector.lineIdentSets.set(line, set); }
      set.add(node.text);
    }
    const next = recordDeclarationAndScope(node, collector, scope, topLevel, activeLocals);
    for (const child of node.namedChildren) {
      const childTop = next.topLevel && (type === "source_file" || type === "program" || type === "declaration");
      walk(child, next.scope, nextSkip, childTop, next.locals);
    }
  };

  walk(root, [], false, true, new Set());
  const lineIdentifiers = new Map<number, readonly string[]>();
  for (const [line, set] of collector.lineIdentSets) lineIdentifiers.set(line, [...set]);

  return {
    extents: collector.extents, metrics: collector.metrics,
    structure: {
      packageName: collector.directives.packageName,
      implicitSiblingScope: language === "kotlin" || language === "java" || language === "swift",
      externalModules: [...collector.directives.externalModules].sort(),
      relativeImports: [...collector.directives.relativeImports].sort(),
      importedSymbolModules: collector.directives.importedSymbolModules,
      unscopedExternalModules: [...collector.directives.unscopedExternalModules].sort(),
      declaredSymbols: [...collector.declaredSymbols].sort(),
      topLevelTypeCount: collector.topLevelTypeCount,
      lineIdentifiers,
    },
  };
}

/** Return 1-based line number of the first hard syntax error, ignoring Kotlin's single-line `_automatic_semicolon` quirk. */
function firstHardSyntaxErrorLine(root: Node): number | null {
  if (!root.hasError) return null;
  const stack: Node[] = [root];
  let visited = 0;
  let minLine: number | null = null;
  while (stack.length) {
    if (++visited > MAX_WALK_NODES) return 1;
    const node = stack.pop()!;
    if (node.isError || (node.isMissing && node.type !== "_automatic_semicolon")) {
      const line = node.startPosition.row + 1;
      if (minLine === null || line < minLine) minLine = line;
    }
    for (const child of node.children) {
      if (child.hasError || child.isError || child.isMissing) stack.push(child);
    }
  }
  return minLine;
}

/** Parse Kotlin, Java, Swift, Dart, or Rust source using the bundled SHA-256-verified WASM grammar. */
export function analyzeTreeSitter(path: string, source: string, deadlineMs = 2000): TreeSitterAnalysis | null {
  const language = LANGUAGE_BY_EXT[extname(path).toLowerCase()];
  if (!language) return null;
  const loaded = loadVerifiedGrammarResult(language);
  if (loaded.status !== "ok") {
    throw new Error(`Bundled tree-sitter-${language} grammar unavailable (${loaded.status}): ${loaded.message}`);
  }
  const parser = new Parser();
  let tree: ReturnType<Parser["parse"]> = null;
  try {
    parser.setLanguage(loaded.language);
    const deadlineAt = performance.now() + deadlineMs;
    tree = parser.parse(source, null, { progressCallback: () => performance.now() >= deadlineAt });
    if (!tree || performance.now() >= deadlineAt) {
      throw new StructuralAnalysisIncompleteError(`WASM parse timed out (${deadlineMs}ms) while analyzing ${path}`);
    }
    const syntaxLine = firstHardSyntaxErrorLine(tree.rootNode);
    if (syntaxLine !== null) {
      throw new SourceSyntaxError(`tree-sitter-${language} rejected syntax`, syntaxLine);
    }
    const { extents, metrics, structure } = extractStructureAndExtents(tree.rootNode, language, path);
    return {
      adapter: `tree-sitter-${language}`,
      language,
      extents,
      metrics,
      capabilities: new Set(["type-extents", "function-extents", "cyclomatic-complexity", "cognitive-complexity", "nesting-depth"]),
      structure,
    };
  } finally {
    tree?.delete();
    parser.delete();
  }
}

export function supportsTreeSitterLanguage(path: string): boolean {
  return Object.hasOwn(LANGUAGE_BY_EXT, extname(path).toLowerCase());
}
