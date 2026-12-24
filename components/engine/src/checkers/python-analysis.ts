import { metricKey, type FileStructureFacts, type SourceExtent } from "./source-units.ts";
import type { NativeAnalysis } from "./source-analysis.ts";
import { SourceSyntaxError } from "./typescript-analysis.ts";
import { runParser, type ParserRunner } from "./native-parser-process.ts";

// Python supplies its maintained AST only. Governance decisions stay in TypeScript.
const bridge = `import ast,json,sys
try:
 src=open(sys.argv[1],encoding='utf-8',errors='replace').read()
 src_lines=src.splitlines()
 tree=ast.parse(src)
except SyntaxError as error:
 print(json.dumps({'syntaxLine':error.lineno or 1}))
 sys.exit(1)
def is_elif_child(parent,child):
 if not (isinstance(parent,ast.If) and isinstance(child,ast.If) and len(parent.orelse)==1 and parent.orelse[0] is child):
  return False
 ln=getattr(child,'lineno',0) or 0
 col=getattr(child,'col_offset',0) or 0
 if 1<=ln<=len(src_lines):
  return src_lines[ln-1][col:].startswith('elif')
 return False
def encode(node,is_elif=False):
 body=getattr(node,'body',[])
 if isinstance(body,ast.AST): body=[body]
 start=getattr(node,'lineno',None) or 1
 col=getattr(node,'col_offset',0) or 0
 extra={}
 if is_elif: extra['is_elif']=True
 if isinstance(node,ast.Import):
  extra['names']=[{'name':a.name,'asname':a.asname or ''} for a in node.names]
 elif isinstance(node,ast.ImportFrom):
  extra['module']=node.module or ''
  extra['level']=node.level or 0
  extra['names']=[{'name':a.name,'asname':a.asname or ''} for a in node.names]
 elif isinstance(node,ast.Name) and isinstance(getattr(node,'ctx',None),ast.Load):
  extra['ident']=node.id
 elif isinstance(node,ast.Attribute):
  extra['ident']=node.attr
 elif type(node).__name__=='match_case':
  pat=getattr(node,'pattern',None)
  is_wild=type(pat).__name__=='MatchAs' and getattr(pat,'name',None) is None and getattr(pat,'pattern',None) is None and getattr(node,'guard',None) is None
  if is_wild: extra['is_wildcard']=True
 elif isinstance(node,ast.Lambda):
  body=[node.body]
 children=list(ast.iter_child_nodes(node))
 return {'kind':type(node).__name__,'name':getattr(node,'name','') or '',
 'start':start,'end':getattr(node,'end_lineno',None) or start,'col':col,
 'values':len(getattr(node,'values',[])),
 'doc':(ast.get_docstring(node,clean=False) or '') if isinstance(node,(ast.Module,ast.ClassDef,ast.FunctionDef,ast.AsyncFunctionDef)) else '',
 'decorators':[item.lineno for item in getattr(node,'decorator_list',[])],
 'body':[i for i,child in enumerate(children) if child in body],
 'children':[encode(child, is_elif_child(node,child)) for child in children],**extra}
print(json.dumps(encode(tree)))
`;
export interface AstImportAlias { name: string; asname: string }
export interface AstNode {
  kind: string; name: string; start: number; end: number; col?: number; values: number; doc: string;
  decorators: number[]; body: number[]; children: AstNode[];
  module?: string; level?: number; names?: AstImportAlias[]; ident?: string;
  is_elif?: boolean; is_wildcard?: boolean;
}
const functions = new Set(["FunctionDef", "AsyncFunctionDef"]);
const controls = new Set(["For", "AsyncFor", "While", "Try", "With", "AsyncWith", "IfExp"]);
function metrics(node: AstNode): readonly [number, number, number] {
  let cyclomatic = 1, cognitive = 0, nesting = 0;
  const visit = (current: AstNode, depth: number): void => {
    let next = depth;
    if (current.kind === "If") {
      cyclomatic++;
      if (current.is_elif) {
        cognitive += 1;
        next = depth;
        nesting = Math.max(nesting, Math.max(depth, 1));
      } else {
        cognitive += 1 + depth;
        next = depth + 1;
        nesting = Math.max(nesting, next);
      }
    } else if (current.kind === "Match") {
      cognitive += 1 + depth;
      next = depth + 1;
      nesting = Math.max(nesting, next);
    } else if (current.kind === "match_case") {
      if (!current.is_wildcard) cyclomatic++;
    } else if (controls.has(current.kind)) {
      cyclomatic++; cognitive += 1 + depth; next = depth + 1; nesting = Math.max(nesting, next);
    } else if (current.kind === "BoolOp") {
      const count = Math.max(1, current.values - 1); cyclomatic += count; cognitive += count;
    }
    for (const child of current.children) if (!functions.has(child.kind) && child.kind !== "Lambda") visit(child, next);
  };
  for (const index of node.body) visit(node.children[index]!, 0);
  return [cyclomatic, cognitive, nesting];
}
function validate(value: unknown): asserts value is AstNode {
  if (!value || typeof value !== "object") throw new Error("Invalid Python AST");
  const node = value as AstNode;
  if (typeof node.kind !== "string" || typeof node.name !== "string" || typeof node.doc !== "string" || !Array.isArray(node.decorators) || node.decorators.some(line => !Number.isInteger(line) || line < 1) || !Number.isInteger(node.start) || node.start < 1 ||
      !Number.isInteger(node.end) || node.end < node.start || !Number.isInteger(node.values) || node.values < 0 || !Array.isArray(node.children) || !Array.isArray(node.body) || node.body.some(i => !Number.isInteger(i) || i < 0 || i >= node.children.length)) throw new Error("Invalid Python AST");
  for (const child of node.children) validate(child);
}
export async function parsePythonAst(path: string, runner: ParserRunner = runParser): Promise<AstNode | null> {
  const result = await runner("python3", ["-I", "-c", bridge, path]);
  if (!result) return null;
  const decoded: unknown = JSON.parse(result.stdout);
  if (result.code === 1 && decoded && typeof decoded === "object" && "syntaxLine" in decoded && Number.isInteger(decoded.syntaxLine) && Number(decoded.syntaxLine) > 0)
    throw new SourceSyntaxError("Python syntax rejected", Number(decoded.syntaxLine));
  if (result.code !== 0) throw new Error("Python AST process failed");
  validate(decoded);
  return decoded;
}
export async function analyzePython(path: string, runner: ParserRunner = runParser): Promise<NativeAnalysis | null> {
  const decoded = await parsePythonAst(path, runner);
  if (!decoded) return null;
  const externalModules = new Set<string>(), relativeImports = new Set<string>();
  const importedSymbolModules = new Map<string, string>(), unscopedExternalModules = new Set<string>();
  const declaredSymbols = new Set<string>(), lineIdentSets = new Map<number, Set<string>>();
  let topLevelTypeCount = 0;

  const analysis: NativeAnalysis = { adapter: "python-ast", extents: [], metrics: new Map(),
    capabilities: new Set(["type-extents", "function-extents", "cyclomatic-complexity", "cognitive-complexity", "nesting-depth"]) };
  const visit = (node: AstNode, scope: string[]): void => {
    if (node.kind === "Import" && Array.isArray(node.names)) {
      for (const item of node.names) {
        if (!item.name) continue;
        externalModules.add(item.name);
        importedSymbolModules.set(item.asname || item.name.split(".")[0]!, item.name);
      }
    } else if (node.kind === "ImportFrom") {
      const level = node.level ?? 0, mod = node.module ?? "";
      if (level === 1 && !mod.includes(".")) {
        if (mod) relativeImports.add(`.${mod}`);
        else if (Array.isArray(node.names)) for (const item of node.names) if (item.name && item.name !== "*") relativeImports.add(`.${item.name}`);
      } else if (level >= 1 || mod) {
        const target = level >= 1 ? `${".".repeat(level)}${mod}` : mod;
        externalModules.add(target);
        const aliases = Array.isArray(node.names) ? node.names : [];
        if (aliases.some(a => a.name === "*") || !aliases.length) unscopedExternalModules.add(target);
        else for (const a of aliases) importedSymbolModules.set(a.asname || a.name, target);
      }
    } else if (typeof node.ident === "string" && node.ident.length >= 2) {
      let set = lineIdentSets.get(node.start);
      if (!set) { set = new Set(); lineIdentSets.set(node.start, set); }
      set.add(node.ident);
    }

    let next = scope;
    const col = node.col ?? 0;
    const kind: SourceExtent["kind"] | null = node.kind === "ClassDef" ? "type" : (functions.has(node.kind) || node.kind === "Lambda") ? "function" : null;
    if (kind) {
      const anonymous = node.kind === "Lambda";
      const localName = anonymous ? `<lambda@${node.start}:${col}>` : node.name;
      if (scope.length === 0 && !anonymous) {
        if (kind === "type") topLevelTypeCount++;
        if (node.name && !node.name.startsWith("_")) declaredSymbols.add(node.name);
      }
      next = [...scope, localName]; const name = next.join(".");
      analysis.extents.push({ kind, name, start: node.start, end: node.end, column: col, ...(anonymous ? { anonymous: true } : {}) });
      if (kind === "function") analysis.metrics.set(metricKey(name, node.start, col), metrics(node));
    }
    for (const child of node.children) visit(child, next);
  };
  visit(decoded, []);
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
