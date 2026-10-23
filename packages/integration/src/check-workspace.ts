import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { API } from "typescript/unstable/async";
import {
  LanguageVariant, SyntaxKind, isCallExpression, isExportDeclaration,
  isExternalModuleReference, isIdentifier, isImportDeclaration,
  isImportEqualsDeclaration, isImportTypeNode, isLiteralTypeNode,
  isMetaProperty, isNamedExports, isNamedImports, isNewExpression, isNoSubstitutionTemplateLiteral,
  isPropertyAccessExpression, isStringLiteral,
} from "typescript/unstable/ast";
import { createScanner } from "typescript/unstable/ast/scanner";
import type { Node, SourceFile } from "typescript/unstable/ast";
import { z } from "zod";

const ExportConditions = z.record(z.string(), z.string().nullable());
const PackageExports = z.record(z.string(), z.union([z.string(), ExportConditions]));
const DependencyDeclarations = z.record(z.string(), z.string());
const PackageManifest = z.object({
  name: z.string(),
  version: z.string(),
  private: z.boolean(),
  type: z.string(),
  workspaces: z.array(z.string()).optional(),
  dependencies: DependencyDeclarations.default({}),
  devDependencies: DependencyDeclarations.default({}),
  peerDependencies: DependencyDeclarations.default({}),
  optionalDependencies: DependencyDeclarations.default({}),
  exports: PackageExports.default({}),
}).passthrough();
const CompilerConfiguration = z.object({
  extends: z.string().optional(),
  compilerOptions: z.object({
    paths: z.record(z.string(), z.array(z.string())).default({}),
    customConditions: z.array(z.string()).optional(),
    baseUrl: z.unknown().optional(),
  }).passthrough().default({ paths: {} }),
}).passthrough();
type ExportValue = z.infer<typeof PackageExports> | z.infer<typeof ExportConditions> | string | null;
type Definition = {
  name: string;
  directory: string;
  dependencies: string[];
  exports: z.infer<typeof PackageExports>;
};

const repositoryRoot = fileURLToPath(new URL("../../../", import.meta.url));
const definitions: Definition[] = [
  { name: "@sepetkit/web", directory: "apps/web", dependencies: ["@sepetkit/contracts"], exports: {} },
  { name: "@sepetkit/landing", directory: "apps/landing", dependencies: [], exports: {} },
  { name: "@sepetkit/api", directory: "apps/api", dependencies: ["@sepetkit/contracts"], exports: {
    "./tooling/auth": { browser: null, node: "./src/auth.ts" },
    "./tooling/token": { browser: null, node: "./src/token.ts" },
    "./tooling/mailer": { browser: null, node: "./src/mailer.ts" },
    "./tooling/paytr": { browser: null, node: "./src/paytr.ts" },
    "./tooling/payment-policy": { browser: null, node: "./src/payment-policy.ts" },
    "./tooling/commerce": { browser: null, node: "./src/commerce.ts" },
    "./tooling/payment-provider": { browser: null, node: "./src/payment-provider.ts" },
    "./tooling/development-bootstrap": { browser: null, node: "./src/development/bootstrap.ts" },
    "./tooling/development-providers": { browser: null, node: "./src/development/providers.ts" },
    "./tooling/sade-store": { browser: null, node: "./src/development/sade-store.ts" },
    "./tooling/sade-store.html": { browser: null, node: "./src/development/sade-store.html" },
    "./tooling/worker": { browser: null, node: "./src/worker.ts" },
  } },
  { name: "@sepetkit/contracts", directory: "packages/contracts", dependencies: [], exports: {
    "./commerce": "./src/commerce-contracts.ts",
    "./editor-document": "./src/editor-document.ts",
    "./merchant": "./src/merchant.ts",
    "./workspace": "./src/workspace.ts",
    "./catalog": "./src/catalog.ts",
    "./activity": "./src/activity.ts",
    "./team": "./src/team.ts",
    "./date-time": "./src/date-time.ts",
    "./cart-appearance": { types: "./src/cart-appearance.d.ts", default: "./src/cart-appearance.js" },
  } },
  { name: "@sepetkit/embed", directory: "packages/embed", dependencies: ["@sepetkit/contracts"], exports: {
    "./cart-view": { types: "./src/cart-view.d.ts", default: "./src/cart-view.js" },
  } },
  { name: "@sepetkit/integration", directory: "packages/integration", dependencies: [
    "@sepetkit/api", "@sepetkit/contracts", "@sepetkit/web", "@sepetkit/embed", "@sepetkit/landing",
  ], exports: {} },
];
type Owner = { definition: Definition; root: string; dependencies: Set<string>; runtimeDependencies: Set<string>; exports: z.infer<typeof PackageExports> };
type Context = "runtime" | "test" | "tooling";
type File = { path: string; owner: Owner; context: Context };
type Edge = { specifier: string; line: number; typeOnly: boolean };
const diagnostics: string[] = [];
let violationCount = 0;
let edgeCount = 0;
let protocolExemptions = 0;
function report(path: string, line: number, message: string): void {
  violationCount++;
  if (diagnostics.length < 60) diagnostics.push(`${relative(repositoryRoot, path)}:${line}: ${message.replace(/[\r\n\t]/g, " ").slice(0, 400)}`);
}
function readJson(path: string): unknown {
  const scanner = createScanner(true, LanguageVariant.Standard, readFileSync(path, "utf8"));
  const tokens: string[] = [];
  for (let kind = scanner.scan(); kind !== SyntaxKind.EndOfFile; kind = scanner.scan()) tokens.push(scanner.getTokenText());
  const json = tokens.filter((token, index) => token !== "," || (tokens[index + 1] !== "}" && tokens[index + 1] !== "]")).join(" ");
  return JSON.parse(json);
}
function inside(root: string, path: string): boolean {
  const difference = relative(root, path);
  return difference === "" || (!isAbsolute(difference) && difference !== ".." && !difference.startsWith(`..${sep}`));
}
function sameExport(actual: ExportValue | undefined, expected: ExportValue | undefined): boolean {
  if (typeof expected !== "object" || expected === null) return actual === expected;
  if (typeof actual !== "object" || actual === null) return false;
  const keys = Object.keys(expected);
  const actualKeys = Object.keys(actual);
  const ordered = keys.every(key => key.startsWith("."))
    ? actualKeys.length === keys.length && keys.every(key => Object.hasOwn(actual, key))
    : actualKeys.join("\n") === keys.join("\n");
  return ordered && keys.every(key => sameExport(actual[key], expected[key]));
}
function exportTargets(value: ExportValue): string[] {
  if (typeof value === "string") return [value];
  if (value === null) return [];
  return Object.values(value).flatMap(exportTargets);
}
function context(owner: Owner, path: string): Context {
  const local = relative(owner.root, path).split(sep).join("/");
  if (/(^|\/)(test|tests|__tests__)\//.test(local) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(local)) return "test";
  if (owner.definition.name === "@sepetkit/integration" || local === "vite.config.ts" || local === "build.ts") return "tooling";
  return "runtime";
}
const codeExtension = /\.[cm]?[jt]sx?$/;
function collect(owner: Owner, directory: string, files: File[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      report(path, 1, "source symlinks are not allowed; keep inspected source inside its owner");
    } else if (entry.isDirectory()) {
      if (!["node_modules", "dist", "dist-dev", ".turbo", ".git"].includes(entry.name)) collect(owner, path, files);
    } else if (entry.isFile() && (codeExtension.test(entry.name) || extname(path) === ".css")) {
      files.push({ path, owner, context: context(owner, path) });
    }
  }
}
const browserPackages: Record<string, true> = {
  react: true, "react-dom": true, "@heroui/react": true, "@heroui/styles": true,
  "@hugeicons/react": true, "@hugeicons/core-free-icons": true, motion: true, ogl: true,
  "class-variance-authority": true, clsx: true, "tailwind-merge": true,
  "tw-animate-css": true, tailwindcss: true, "@fontsource-variable/geist": true, "@fontsource/inter": true,
};
const workerPackages: Record<string, true> = {
  "better-auth": true, "@better-auth/drizzle-adapter": true, "drizzle-orm": true,
  zod: true, "@cloudflare/workers-types": true,
};
const builtins = new Set(builtinModules.map(name => name.replace(/^node:/, "")));
function localTarget(file: File, specifier: string, line: number): void {
  const path = specifier.startsWith("@/") ? resolve(file.owner.root, "src", specifier.slice(2)) : resolve(dirname(file.path), specifier);
  if (!inside(file.owner.root, path) || file.owner.definition.directory === "." && definitions.some(definition => inside(join(repositoryRoot, definition.directory), path))) {
    report(file.path, line, `relative import ${JSON.stringify(specifier)} escapes ${file.owner.definition.name}; use a finite package export`);
    return;
  }
  const stem = path.replace(/\.[cm]?jsx?$/, "");
  const candidates = [path, ...[".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mts", ".cts", ".mjs", ".cjs"].map(extension => stem + extension), ...["index.ts", "index.tsx", "index.js", "index.d.ts"].map(name => join(path, name))];
  const target = candidates.find(candidate => existsSync(candidate) && statSync(candidate).isFile());
  if (!target) {
    report(file.path, line, `cannot resolve local import ${JSON.stringify(specifier)}`);
  } else if (!inside(file.owner.root, realpathSync(target))) {
    report(file.path, line, `import ${JSON.stringify(specifier)} resolves through a symlink outside its owner`);
  } else if (file.context === "runtime" && context(file.owner, target) !== "runtime") {
    report(file.path, line, `runtime imports ${context(file.owner, target)} source ${relative(repositoryRoot, target)}`);
  }
}
function checkEdge(file: File, edge: Edge, owners: Map<string, Owner>): void {
  edgeCount++;
  const specifier = edge.specifier.split(/[?#]/, 1)[0] ?? edge.specifier;
  if (specifier.startsWith("@/")) {
    if (file.owner.definition.name !== "@sepetkit/web") report(file.path, edge.line, "the @/ alias belongs only to web");
    else localTarget(file, specifier, edge.line);
    return;
  }
  if (specifier.startsWith(".")) { localTarget(file, specifier, edge.line); return; }
  const name = specifier.startsWith("@") ? specifier.split("/").slice(0, 2).join("/") : specifier.split("/")[0] ?? specifier;
  const target = owners.get(name);
  if (target) {
    if (!file.owner.dependencies.has(name)) report(file.path, edge.line, `declare ${name} directly with workspace:* before importing it`);
    const key = specifier === name ? "." : `.${specifier.slice(name.length)}`;
    if (!Object.hasOwn(target.exports, key)) report(file.path, edge.line, `${name} does not export ${key}; deep/private source imports are forbidden`);
    const allowed = file.owner.definition.name === "@sepetkit/integration"
      ? name === "@sepetkit/contracts" || (name === "@sepetkit/api" && key.startsWith("./tooling/"))
      : name === "@sepetkit/contracts" && ["@sepetkit/web", "@sepetkit/embed", "@sepetkit/api"].includes(file.owner.definition.name);
    if (!allowed) report(file.path, edge.line, `${file.owner.definition.name} ${file.context} cannot import ${specifier}`);
    return;
  }
  if (specifier.startsWith("@sepetkit/")) { report(file.path, edge.line, `unknown workspace ${name}`); return; }
  const builtin = specifier.startsWith("node:") || builtins.has(specifier);
  const bun = specifier === "bun" || specifier.startsWith("bun:");
  if (builtin || bun) {
    if (file.context === "runtime" && (bun || file.owner.definition.name !== "@sepetkit/api")) report(file.path, edge.line, `${file.owner.definition.name} runtime cannot import host module ${specifier}`);
    if (bun && !file.owner.dependencies.has("@types/bun")) report(file.path, edge.line, "Bun imports require the owner's direct @types/bun dependency");
    return;
  }
  if (isAbsolute(specifier) || specifier.includes(":") || specifier.startsWith("#") || specifier.startsWith("~")) {
    report(file.path, edge.line, `unsupported import ${JSON.stringify(specifier)} bypasses package ownership`);
    return;
  }
  if (!file.owner.dependencies.has(name)) report(file.path, edge.line, `missing direct dependency ${name} in ${file.owner.definition.directory}/package.json`);
  if (file.context !== "runtime") return;
  const ownerName = file.owner.definition.name;
  if (ownerName === "@sepetkit/contracts") report(file.path, edge.line, `neutral source cannot import external/host authority ${specifier}`);
  else if (["@sepetkit/web", "@sepetkit/embed", "@sepetkit/landing"].includes(ownerName)) {
    const browserEntry = Object.hasOwn(browserPackages, name) && (specifier === name
      || ["react/jsx-runtime", "react/jsx-dev-runtime", "react/compiler-runtime", "react-dom/client", "motion/react"].includes(specifier)
      || (file.path.endsWith(".css") || specifier.endsWith(".css")) && ["@heroui/styles", "@fontsource-variable/geist", "@fontsource/inter"].includes(name));
    if (!browserEntry && specifier !== "better-auth/react") report(file.path, edge.line, `browser source cannot import server/tooling entry ${specifier}`);
  } else if (ownerName === "@sepetkit/api" && !Object.hasOwn(workerPackages, name)) report(file.path, edge.line, `API runtime cannot import browser/tooling package ${specifier}`);
  if (!edge.typeOnly && !file.path.endsWith(".css") && !file.owner.runtimeDependencies.has(name)) {
    report(file.path, edge.line, `runtime source requires ${name} in dependencies, not only devDependencies`);
  }
}
function literal(node: Node | undefined): string | undefined {
  return node && (isStringLiteral(node) || isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined;
}
function sdkProtocol(file: File, node: Node | undefined): boolean {
  if (relative(repositoryRoot, file.path).split(sep).join("/") !== "packages/embed/src/embed.js" || !node || !isPropertyAccessExpression(node) || node.name.getText() !== "href") return false;
  const expression = node.expression;
  if (!isNewExpression(expression) || !isIdentifier(expression.expression) || expression.expression.text !== "URL" || expression.arguments?.length !== 2) return false;
  const [url, base] = expression.arguments;
  if (literal(url) !== "/cart-appearance.js?v=2" && literal(url) !== "/cart-view.js?v=2") return false;
  return !!base && isPropertyAccessExpression(base) && isIdentifier(base.expression) && base.expression.text === "script" && base.name.getText() === "src";
}
function astEdges(file: File, source: SourceFile, owners: Map<string, Owner>): void {
  function emit(node: Node, argument: Node | undefined, computed: boolean, typeOnly: boolean, publicSdk = false): void {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    const specifier = literal(argument);
    if (specifier !== undefined) checkEdge(file, { specifier, line, typeOnly: typeOnly || source.isDeclarationFile }, owners);
    else if (publicSdk && sdkProtocol(file, argument)) protocolExemptions++;
    else if (!computed || file.context === "runtime") report(file.path, line, "computed module import cannot be inspected; use a literal package or local source import");
  }
  function visit(node: Node): void {
    if (isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = clause?.phaseModifier === SyntaxKind.TypeKeyword || !!clause && !clause.name && !!clause.namedBindings && isNamedImports(clause.namedBindings) && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every(element => element.isTypeOnly);
      emit(node, node.moduleSpecifier, false, typeOnly);
    } else if (isExportDeclaration(node) && node.moduleSpecifier) {
      const typeOnly = node.isTypeOnly || !!node.exportClause && isNamedExports(node.exportClause) && node.exportClause.elements.length > 0 && node.exportClause.elements.every(element => element.isTypeOnly);
      emit(node, node.moduleSpecifier, false, typeOnly);
    } else if (isImportTypeNode(node)) emit(node, isLiteralTypeNode(node.argument) ? node.argument.literal : undefined, false, true);
    else if (isImportEqualsDeclaration(node) && isExternalModuleReference(node.moduleReference)) emit(node, node.moduleReference.expression, false, node.isTypeOnly);
    else if (isCallExpression(node)) {
      const expression = node.expression;
      const dynamicImport = expression.kind === SyntaxKind.ImportKeyword;
      const requireCall = isIdentifier(expression) && expression.text === "require";
      const requireResolve = isPropertyAccessExpression(expression) && isIdentifier(expression.expression) && expression.expression.text === "require" && expression.name.getText() === "resolve";
      const importResolve = isPropertyAccessExpression(expression) && isMetaProperty(expression.expression) && expression.expression.keywordToken === SyntaxKind.ImportKeyword && expression.name.getText() === "resolve";
      if (dynamicImport || requireCall || requireResolve || importResolve) emit(node, node.arguments[0], true, false, dynamicImport);
    }
    node.forEachChild(visit);
  }
  visit(source);
  for (const reference of source.typeReferenceDirectives) checkEdge(file, { specifier: reference.fileName === "bun" ? "@types/bun" : reference.fileName, line: source.getLineAndCharacterOfPosition(reference.pos).line + 1, typeOnly: true }, owners);
  for (const reference of source.referencedFiles) checkEdge(file, { specifier: reference.fileName.startsWith(".") ? reference.fileName : `./${reference.fileName}`, line: source.getLineAndCharacterOfPosition(reference.pos).line + 1, typeOnly: true }, owners);
}
type CssToken = { value: string; kind: "string" | "word" | "punctuation"; line: number; escaped: boolean };
function cssEdges(file: File, owners: Map<string, Owner>): void {
  const text = readFileSync(file.path, "utf8");
  const tokens: CssToken[] = [];
  let line = 1;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (char === "\n") { line++; index++; continue; }
    if (char && /\s/.test(char)) { index++; continue; }
    if (text.startsWith("/*", index)) {
      const end = text.indexOf("*/", index + 2);
      if (end < 0) { report(file.path, line, "unterminated CSS comment"); break; }
      while (index < end + 2) { if (text[index] === "\n") line++; index++; }
      continue;
    }
    const startLine = line;
    if (char === "\"" || char === "'") {
      const quote = char;
      let value = "";
      let escaped = false;
      index++;
      while (index < text.length && text[index] !== quote) {
        if (text[index] === "\\") { escaped = true; index++; }
        if (text[index] === "\n") line++;
        value += text[index++] ?? "";
      }
      if (index === text.length) report(file.path, startLine, "unterminated CSS string");
      index++;
      tokens.push({ value, kind: "string", line: startLine, escaped });
    } else if (char && /[a-zA-Z0-9_@./~:-]/.test(char)) {
      const start = index++;
      while (index < text.length && /[a-zA-Z0-9_@./~:-]/.test(text[index] ?? "")) index++;
      tokens.push({ value: text.slice(start, index), kind: "word", line: startLine, escaped: false });
    } else {
      tokens.push({ value: char ?? "", kind: "punctuation", line: startLine, escaped: false });
      index++;
    }
  }
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const next = tokens[index + 1];
    if (token?.kind !== "word") continue;
    const resource = token?.value.toLowerCase() === "@import"
      ? next?.kind === "word" && next.value.toLowerCase() === "url" ? tokens[index + 3] : next
      : token?.value.toLowerCase() === "url" && next?.value === "(" ? tokens[index + 2] : undefined;
    if (!resource) continue;
    if (resource.escaped) { report(file.path, resource.line, "escaped CSS resource strings cannot be inspected; use a literal resource path"); continue; }
    const value = resource.value;
    const cssImport = token?.value.toLowerCase() === "@import";
    if (value.startsWith("/") || value.startsWith("#") || value.includes(":") || (!cssImport && !value.startsWith("@") && !value.startsWith("~"))) continue;
    checkEdge(file, { specifier: value, line: resource.line, typeOnly: false }, owners);
  }
}
async function main(): Promise<void> {
  const rootManifestPath = join(repositoryRoot, "package.json");
  const rootManifest = PackageManifest.parse(readJson(rootManifestPath));
  if (JSON.stringify(rootManifest.workspaces) !== JSON.stringify(["apps/*", "packages/*"])) report(rootManifestPath, 1, "expected exactly the apps/* and packages/* workspace roots");
  for (const family of ["apps", "packages"]) {
    for (const entry of readdirSync(join(repositoryRoot, family), { withFileTypes: true })) {
      if ((entry.isDirectory() || entry.isSymbolicLink()) && existsSync(join(repositoryRoot, family, entry.name, "package.json")) && !definitions.some(definition => definition.directory === `${family}/${entry.name}`)) report(rootManifestPath, 1, `unexpected workspace ${family}/${entry.name}; the gate owns a finite six-package graph`);
    }
  }
  const owners = new Map<string, Owner>();
  const declaredGraph = new Map<string, string[]>();
  for (const definition of definitions) {
    const root = join(repositoryRoot, definition.directory);
    const path = join(root, "package.json");
    const manifest = PackageManifest.parse(readJson(path));
    if (manifest.name !== definition.name || manifest.private !== true || manifest.type !== "module" || manifest.version !== "0.0.0") report(path, 1, `expected private ESM workspace ${definition.name} at version 0.0.0`);
    if (["main", "module", "types", "typings", "browser", "imports"].some(field => manifest[field] !== undefined)) report(path, 1, "legacy entry fields and package import aliases bypass the selected finite export contract");
    const runtime = manifest.dependencies;
    if (definition.name === "@sepetkit/contracts" && Object.keys(runtime).length !== 0) report(path, 1, "contracts has no runtime dependencies; neutral source must remain host-independent");
    if (definition.name === "@sepetkit/embed" && Object.keys(runtime).some(name => name !== "@sepetkit/contracts")) report(path, 1, "embed runtime depends only on neutral contracts");
    const groups = [runtime, manifest.devDependencies, manifest.peerDependencies, manifest.optionalDependencies];
    const declared = new Set(groups.flatMap(group => Object.keys(group)));
    const workspaceEdges = new Set<string>();
    for (const group of groups) for (const [name, version] of Object.entries(group)) {
      if (name.startsWith("@sepetkit/") || version.startsWith("workspace:")) {
        workspaceEdges.add(name);
        if (!definitions.some(candidate => candidate.name === name) || version !== "workspace:*") report(path, 1, `${name} must name a known workspace and use workspace:*`);
      }
    }
    if ([...workspaceEdges].sort().join("\n") !== [...definition.dependencies].sort().join("\n")) report(path, 1, `workspace dependencies must be exactly ${definition.dependencies.join(", ") || "none"}`);
    declaredGraph.set(definition.name, [...workspaceEdges]);
    const exports = manifest.exports;
    if (!sameExport(exports, definition.exports)) report(path, 1, "exports must match the selected finite map and condition order; no root, wildcard, private source, or API types/default bypass");
    for (const target of exportTargets(exports)) {
      const targetPath = resolve(root, target);
      if (!target.startsWith("./src/") || target.includes("*") || !inside(root, targetPath) || !existsSync(targetPath) || !statSync(targetPath).isFile() || !inside(root, realpathSync(targetPath))) report(path, 1, `export target ${JSON.stringify(target)} must be an existing, owner-local source file`);
    }
    owners.set(definition.name, { definition, root, dependencies: declared, runtimeDependencies: new Set(Object.keys(runtime)), exports });
  }
  const visited = new Set<string>();
  const active = new Set<string>();
  function visit(name: string, chain: string[]): void {
    if (active.has(name)) { report(rootManifestPath, 1, `workspace cycle ${[...chain, name].join(" -> ")}`); return; }
    if (visited.has(name)) return;
    active.add(name);
    for (const dependency of declaredGraph.get(name) ?? []) visit(dependency, [...chain, name]);
    active.delete(name);
    visited.add(name);
  }
  for (const name of owners.keys()) visit(name, []);
  const files: File[] = [];
  for (const owner of owners.values()) {
    collect(owner, join(owner.root, "src"), files);
    for (const directory of ["test", "tests", "__tests__"]) {
      const path = join(owner.root, directory);
      if (existsSync(path)) collect(owner, path, files);
    }
    if (["@sepetkit/web", "@sepetkit/landing"].includes(owner.definition.name)) collect(owner, join(owner.root, "public"), files);
    for (const entry of readdirSync(owner.root, { withFileTypes: true })) {
      if (entry.isFile() && codeExtension.test(entry.name)) files.push({ path: join(owner.root, entry.name), owner, context: context(owner, join(owner.root, entry.name)) });
    }
  }
  const rootOwner: Owner = { definition: { name: "sepetkit", directory: ".", dependencies: [], exports: {} }, root: repositoryRoot, dependencies: new Set([...Object.keys(rootManifest.dependencies), ...Object.keys(rootManifest.devDependencies)]), runtimeDependencies: new Set(), exports: {} };
  for (const entry of readdirSync(repositoryRoot, { withFileTypes: true })) {
    if (entry.isFile() && codeExtension.test(entry.name)) files.push({ path: join(repositoryRoot, entry.name), owner: rootOwner, context: "tooling" });
  }
  for (const owner of [...owners.values(), rootOwner]) for (const entry of readdirSync(owner.root, { withFileTypes: true })) {
    if (!entry.isFile() || !/^tsconfig(?:\.[\w-]+)?\.json$/.test(entry.name)) continue;
    const path = join(owner.root, entry.name);
    const config = CompilerConfiguration.parse(readJson(path));
    const compiler = config.compilerOptions;
    const paths = compiler.paths;
    for (const [alias, targets] of Object.entries(paths)) {
      if (owner.definition.name !== "@sepetkit/web" || alias !== "@/*" || JSON.stringify(targets) !== JSON.stringify(["./src/*"])) report(path, 1, `path alias ${alias} bypasses package exports; only web @/* -> ./src/* is allowed`);
    }
    if (compiler.baseUrl !== undefined) report(path, 1, "baseUrl bypasses the selected resolver contract");
    if (typeof config.extends === "string" && ![join(repositoryRoot, "tsconfig.base.json"), join(owner.root, "tsconfig.json")].includes(resolve(dirname(path), config.extends))) report(path, 1, "tsconfig extends must use the inspected owner tsconfig.json or root tsconfig.base.json");
    if (owner.definition.name === "@sepetkit/integration" && entry.name === "tsconfig.json" && JSON.stringify(compiler.customConditions) !== JSON.stringify(["node"])) report(path, 1, "integration must resolve API tooling with customConditions [\"node\"]");
    if ((["@sepetkit/web", "@sepetkit/landing", "@sepetkit/embed", "@sepetkit/contracts"].includes(owner.definition.name) || path === join(repositoryRoot, "tsconfig.base.json")) && Array.isArray(compiler.customConditions) && compiler.customConditions.includes("node")) report(path, 1, "browser/neutral or shared compiler configs cannot opt into node exports");
  }
  for (const file of files) if (extname(file.path) === ".css") cssEdges(file, owners);
  const sourceFiles = files.filter(file => codeExtension.test(file.path));
  // Separate JS roots keep colocated declarations from shadowing their implementation files.
  const virtualConfigs = new Map<string, string>();
  const groups = [sourceFiles.filter(file => /\.[cm]?tsx?$/.test(file.path)), sourceFiles.filter(file => /\.[cm]?jsx?$/.test(file.path))];
  for (const [index, group] of groups.entries()) virtualConfigs.set(join(repositoryRoot, `tsconfig.workspace-gate-${index}.json`), JSON.stringify({ compilerOptions: { allowJs: true, noResolve: true, noLib: true, types: [], jsx: "preserve", target: "esnext", noEmit: true }, files: group.map(file => file.path) }));
  const api = new API({ cwd: repositoryRoot, fs: { readFile: path => virtualConfigs.get(path), fileExists: path => virtualConfigs.has(path) ? true : undefined } });
  try {
    const snapshot = await api.updateSnapshot({ openProjects: [...virtualConfigs.keys()] });
    try {
      for (const [index, group] of groups.entries()) {
        const configPath = join(repositoryRoot, `tsconfig.workspace-gate-${index}.json`);
        const project = snapshot.getProject(configPath);
        if (!project) throw new Error(`parser did not open ${relative(repositoryRoot, configPath)}`);
        for (const file of group) {
          const source = await project.program.getSourceFile(file.path);
          if (!source) { report(file.path, 1, "TypeScript parser omitted this source; graph inspection is incomplete"); continue; }
          for (const diagnostic of await project.program.getSyntacticDiagnostics(file.path)) report(file.path, source.getLineAndCharacterOfPosition(Math.max(0, diagnostic.pos)).line + 1, `cannot inspect invalid syntax: ${diagnostic.text}`);
          astEdges(file, source, owners);
        }
      }
    } finally { await snapshot.dispose(); }
  } finally { await api.close(); }
  for (const diagnostic of diagnostics) process.stderr.write(`${diagnostic}\n`);
  if (violationCount > diagnostics.length) process.stderr.write(`${violationCount - diagnostics.length} additional violations omitted. Fix the first diagnostics and rerun.\n`);
  if (violationCount) {
    process.stderr.write(`Workspace boundary check failed with ${violationCount} violation(s).\n`);
    process.exitCode = 1;
  } else process.stdout.write(`Workspace boundaries valid. Inspected 6 workspaces, ${files.length} source/CSS files and ${edgeCount} import edges. Classic embed protocol exemptions: ${protocolExemptions} exact SDK URL import(s).\n`);
}
main().catch((error: unknown) => {
  for (const diagnostic of diagnostics) process.stderr.write(`${diagnostic}\n`);
  const message = (error instanceof Error ? error.message : String(error)).replaceAll(repositoryRoot, "").replace(/[\r\n\t]/g, " ").slice(0, 400);
  process.stderr.write(`Workspace boundary inspection failed: ${message}\n`);
  process.exitCode = 1;
});
