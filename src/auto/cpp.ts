/**
 * Client-side Arduino/C++ subset used by autonomous.cpp.
 * No eval: student code is parsed and interpreted in TypeScript.
 */
import {
  AUTO_EXAMPLE_ENABLED,
  AUTONOMOUS_ENABLED,
  BattState,
  CONTROL_TICK_MS,
  SAFE_COMMAND,
  type AutoCommand,
  type AutoState,
} from "./firmware";

export interface Diagnostic {
  line: number;
  message: string;
  severity: "error" | "warning";
}

export interface CompileOptions {
  autoExampleEnabled?: boolean;
}

export interface CompiledRoutine {
  diagnostics: Diagnostic[];
  ok: boolean;
  runBegin: () => void;
  runLoop: (state: AutoState) => AutoCommand;
  runEnd: () => void;
  resetStatics: () => void;
}

type TypeName =
  | "void"
  | "bool"
  | "int"
  | "int16_t"
  | "int32_t"
  | "uint8_t"
  | "uint16_t"
  | "uint32_t"
  | "float"
  | "double"
  | "AutoCommand"
  | "AutoState";

interface Token {
  kind: string;
  value: string;
  line: number;
}

interface Expr {
  kind: string;
  line: number;
  [key: string]: unknown;
}

interface Stmt {
  kind: string;
  line: number;
  [key: string]: unknown;
}

interface FnDecl {
  name: string;
  params: { name: string; type: TypeName }[];
  body: Stmt[];
  line: number;
}

interface GlobalDecl {
  name: string;
  type: TypeName;
  init?: Expr;
  isStatic: boolean;
  line: number;
}

interface Program {
  globals: GlobalDecl[];
  functions: Map<string, FnDecl>;
}

class ParseError extends Error {
  line: number;
  constructor(line: number, message: string) {
    super(message);
    this.line = line;
  }
}

class RuntimeError extends Error {
  line: number;
  constructor(line: number, message: string) {
    super(message);
    this.line = line;
  }
}

const TYPE_NAMES = new Set<string>([
  "void",
  "bool",
  "int",
  "int16_t",
  "int32_t",
  "uint8_t",
  "uint16_t",
  "uint32_t",
  "float",
  "double",
  "AutoCommand",
  "AutoState",
]);

const KEYWORDS = new Set([
  "if",
  "else",
  "switch",
  "case",
  "default",
  "for",
  "while",
  "return",
  "break",
  "continue",
  "static",
  "const",
  "true",
  "false",
  "struct",
]);

const MAX_STEPS = 20000;
const MAX_LOOP = 8000;

function stripComments(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (c === "/" && n === "/") {
      while (i < source.length && source[i] !== "\n") {
        out += " ";
        i++;
      }
      continue;
    }
    if (c === "/" && n === "*") {
      out += "  ";
      i += 2;
      while (i < source.length && !(source[i] === "*" && source[i + 1] === "/")) {
        out += source[i] === "\n" ? "\n" : " ";
        i++;
      }
      if (i < source.length) {
        out += "  ";
        i += 2;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      out += c;
      i++;
      while (i < source.length && source[i] !== quote) {
        if (source[i] === "\\") {
          out += source[i];
          i++;
        }
        if (i < source.length) {
          out += source[i];
          i++;
        }
      }
      if (i < source.length) {
        out += source[i];
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function evalIfExpr(expr: string, defines: Map<string, string>): boolean {
  let text = expr.trim();
  text = text.replace(/defined\s*\(\s*([A-Za-z_]\w*)\s*\)/g, (_, name: string) =>
    defines.has(name) ? "1" : "0",
  );
  text = text.replace(/defined\s+([A-Za-z_]\w*)/g, (_, name: string) => (defines.has(name) ? "1" : "0"));
  text = text.replace(/\b([A-Za-z_]\w*)\b/g, (name) => {
    if (name === "true") return "1";
    if (name === "false") return "0";
    if (!defines.has(name)) return "0";
    const value = defines.get(name) ?? "0";
    return /^-?\d+$/.test(value) ? value : "1";
  });
  if (!/^[\d\s()!&|=<>+-]+$/.test(text)) return false;
  try {
    return Boolean(Function(`"use strict"; return (${text});`)());
  } catch {
    return false;
  }
}

function preprocess(
  source: string,
  options: CompileOptions,
  diagnostics: Diagnostic[],
): string {
  const defines = new Map<string, string>([
    ["CONTROL_TICK_MS", String(CONTROL_TICK_MS)],
    ["AUTONOMOUS_ENABLED", AUTONOMOUS_ENABLED ? "1" : "0"],
    ["AUTO_EXAMPLE_ENABLED", (options.autoExampleEnabled ?? AUTO_EXAMPLE_ENABLED) ? "1" : "0"],
    ["true", "1"],
    ["false", "0"],
    ["BS_UNKNOWN", "0"],
    ["BS_OK", "1"],
    ["BS_WARN", "2"],
    ["BS_CUT", "3"],
    ["BS_SLEEP", "4"],
  ]);

  const lines = stripComments(source).split("\n");
  const stack: { active: boolean; taken: boolean }[] = [];
  const active = () => stack.every((frame) => frame.active);
  const out: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i];
    const trimmed = raw.trim();
    if (trimmed.startsWith("#")) {
      const directive = trimmed.slice(1).trim();
      const [kind, ...rest] = directive.split(/\s+/);
      const arg = directive.slice(kind.length).trim();
      if (kind === "include") {
        out.push("");
        continue;
      }
      if (kind === "ifdef" || kind === "ifndef" || kind === "if") {
        const parent = active();
        let cond = false;
        if (kind === "ifdef") cond = defines.has(rest[0] ?? "");
        else if (kind === "ifndef") cond = !defines.has(rest[0] ?? "");
        else cond = evalIfExpr(arg, defines);
        stack.push({ active: parent && cond, taken: parent && cond });
        out.push("");
        continue;
      }
      if (kind === "elif") {
        const frame = stack[stack.length - 1];
        if (!frame) {
          diagnostics.push({ line: lineNo, message: "#elif without #if", severity: "error" });
        } else {
          const parent = stack.slice(0, -1).every((f) => f.active);
          const cond = !frame.taken && evalIfExpr(arg, defines);
          frame.active = parent && cond;
          frame.taken = frame.taken || cond;
        }
        out.push("");
        continue;
      }
      if (kind === "else") {
        const frame = stack[stack.length - 1];
        if (!frame) diagnostics.push({ line: lineNo, message: "#else without #if", severity: "error" });
        else {
          const parent = stack.slice(0, -1).every((f) => f.active);
          frame.active = parent && !frame.taken;
          frame.taken = true;
        }
        out.push("");
        continue;
      }
      if (kind === "endif") {
        if (!stack.pop()) diagnostics.push({ line: lineNo, message: "#endif without #if", severity: "error" });
        out.push("");
        continue;
      }
      if (!active()) {
        out.push("");
        continue;
      }
      if (kind === "define") {
        const match = arg.match(/^([A-Za-z_]\w*)\s*(.*)$/);
        if (!match) diagnostics.push({ line: lineNo, message: "Invalid #define", severity: "error" });
        else defines.set(match[1], match[2].trim() || "1");
        out.push("");
        continue;
      }
      if (kind === "undef") {
        defines.delete(arg);
        out.push("");
        continue;
      }
      diagnostics.push({ line: lineNo, message: `Unsupported directive #${kind}`, severity: "warning" });
      out.push("");
      continue;
    }

    if (!active()) {
      out.push("");
      continue;
    }

    let expanded = raw;
    for (const [name, value] of defines) {
      if (!value || TYPE_NAMES.has(name) || KEYWORDS.has(name)) continue;
      expanded = expanded.replace(new RegExp(`\\b${name}\\b`, "g"), value);
    }
    out.push(expanded);
  }

  if (stack.length) diagnostics.push({ line: lines.length, message: "Unclosed #if", severity: "error" });
  return out.join("\n");
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  const push = (kind: string, value: string) => tokens.push({ kind, value, line });

  while (i < source.length) {
    const c = source[i];
    if (c === "\n") {
      line++;
      i++;
      continue;
    }
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (["==", "!=", "<=", ">=", "&&", "||", "++", "--", "+=", "-=", "*=", "/=", "<<", ">>"].includes(two)) {
      push(two, two);
      i += 2;
      continue;
    }
    if ("+-*/%<>=!&|^~(){}[],;:?.".includes(c)) {
      push(c, c);
      i++;
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(source[i + 1] ?? ""))) {
      let j = i;
      if (source[j] === "0" && (source[j + 1] === "x" || source[j + 1] === "X")) {
        j += 2;
        while (/[0-9a-fA-F]/.test(source[j] ?? "")) j++;
      } else {
        while (/[0-9]/.test(source[j] ?? "")) j++;
        if (source[j] === ".") {
          j++;
          while (/[0-9]/.test(source[j] ?? "")) j++;
        }
      }
      if (/[uUlL]/.test(source[j] ?? "")) j++;
      push("number", source.slice(i, j));
      i = j;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i + 1;
      while (/[A-Za-z0-9_]/.test(source[j] ?? "")) j++;
      const value = source.slice(i, j);
      push(KEYWORDS.has(value) || TYPE_NAMES.has(value) ? value : "ident", value);
      i = j;
      continue;
    }
    throw new ParseError(line, `Unexpected character '${c}'`);
  }
  tokens.push({ kind: "eof", value: "", line });
  return tokens;
}

class Parser {
  private i = 0;
  private tokens: Token[];
  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  parse(): Program {
    const globals: GlobalDecl[] = [];
    const functions = new Map<string, FnDecl>();
    while (!this.check("eof")) {
      if (this.check("struct")) {
        this.skipStruct();
        continue;
      }
      const isStatic = this.match("static");
      this.match("const");
      const type = this.parseType();
      const name = this.expect("ident").value;
      if (this.match("(")) {
        const params = this.parseParams();
        this.expect(")");
        const body = this.parseBlock();
        functions.set(name, { name, params, body, line: this.prev().line });
      } else {
        let init: Expr | undefined;
        if (this.match("=")) init = this.parseInitializer();
        this.expect(";");
        globals.push({ name, type, init, isStatic, line: this.prev().line });
      }
    }
    return { globals, functions };
  }

  private skipStruct(): void {
    this.expect("struct");
    if (this.check("ident")) this.i++;
    if (this.match("{")) {
      let depth = 1;
      while (depth > 0 && !this.check("eof")) {
        if (this.check("{")) depth++;
        if (this.check("}")) depth--;
        this.i++;
      }
    }
    if (this.check("ident")) this.i++;
    this.expect(";");
  }

  private parseType(): TypeName {
    this.match("const");
    const tok = this.peek();
    if (!TYPE_NAMES.has(tok.kind) && tok.kind !== "ident") {
      throw new ParseError(tok.line, `Expected a type, found '${tok.value || tok.kind}'`);
    }
    if (!TYPE_NAMES.has(tok.value)) {
      throw new ParseError(tok.line, `Unknown type '${tok.value}'`);
    }
    this.i++;
    return tok.value as TypeName;
  }

  private parseParams(): { name: string; type: TypeName }[] {
    const params: { name: string; type: TypeName }[] = [];
    if (this.check(")")) return params;
    if (this.check("void") && this.tokens[this.i + 1]?.kind === ")") {
      this.i++;
      return params;
    }
    do {
      this.match("const");
      const type = this.parseType();
      this.match("&");
      const name = this.expect("ident").value;
      params.push({ name, type });
    } while (this.match(","));
    return params;
  }

  private parseBlock(): Stmt[] {
    this.expect("{");
    const body: Stmt[] = [];
    while (!this.check("}") && !this.check("eof")) body.push(this.parseStmt());
    this.expect("}");
    return body;
  }

  private parseStmt(): Stmt {
    const line = this.peek().line;
    if (this.check("{")) return { kind: "block", line, body: this.parseBlock() };
    if (this.match(";")) return { kind: "empty", line };
    if (this.check("if")) return this.parseIf();
    if (this.check("switch")) return this.parseSwitch();
    if (this.check("for")) return this.parseFor();
    if (this.check("while")) return this.parseWhile();
    if (this.match("return")) {
      const value = this.check(";") ? undefined : this.parseExpr();
      this.expect(";");
      return { kind: "return", line, value };
    }
    if (this.match("break")) {
      this.expect(";");
      return { kind: "break", line };
    }
    if (this.match("continue")) {
      this.expect(";");
      return { kind: "continue", line };
    }
    if (this.isDeclStart()) return this.parseDeclStmt();
    const expr = this.parseExpr();
    this.expect(";");
    return { kind: "expr", line, expr };
  }

  private isDeclStart(): boolean {
    const tok = this.peek();
    if (tok.kind === "static" || tok.kind === "const") return true;
    return TYPE_NAMES.has(tok.kind);
  }

  private parseDeclStmt(): Stmt {
    const line = this.peek().line;
    this.match("static");
    this.match("const");
    const type = this.parseType();
    const decls: { name: string; init?: Expr }[] = [];
    do {
      const name = this.expect("ident").value;
      const init = this.match("=") ? this.parseInitializer() : undefined;
      decls.push({ name, init });
    } while (this.match(","));
    this.expect(";");
    return { kind: "decl", line, type, decls };
  }

  private parseInitializer(): Expr {
    if (this.check("{")) {
      const line = this.peek().line;
      this.i++;
      const items: Expr[] = [];
      if (!this.check("}")) {
        do items.push(this.parseExpr());
        while (this.match(","));
      }
      this.expect("}");
      return { kind: "aggregate", line, items };
    }
    return this.parseExpr();
  }

  private parseIf(): Stmt {
    const line = this.expect("if").line;
    this.expect("(");
    const test = this.parseExpr();
    this.expect(")");
    const then = this.parseStmt();
    const otherwise = this.match("else") ? this.parseStmt() : undefined;
    return { kind: "if", line, test, then, otherwise };
  }

  private parseSwitch(): Stmt {
    const line = this.expect("switch").line;
    this.expect("(");
    const value = this.parseExpr();
    this.expect(")");
    this.expect("{");
    const cases: { test?: Expr; body: Stmt[]; line: number }[] = [];
    while (!this.check("}") && !this.check("eof")) {
      if (this.match("case")) {
        const test = this.parseExpr();
        this.expect(":");
        cases.push({ test, body: [], line: this.prev().line });
      } else if (this.match("default")) {
        this.expect(":");
        cases.push({ body: [], line: this.prev().line });
      } else {
        if (!cases.length) throw new ParseError(this.peek().line, "Statement before first case");
        cases[cases.length - 1].body.push(this.parseStmt());
      }
    }
    this.expect("}");
    return { kind: "switch", line, value, cases };
  }

  private parseFor(): Stmt {
    const line = this.expect("for").line;
    this.expect("(");
    let init: Stmt | undefined;
    if (!this.check(";")) {
      init = this.isDeclStart() ? this.parseDeclStmt() : (() => {
        const expr = this.parseExpr();
        this.expect(";");
        return { kind: "expr", line, expr } as Stmt;
      })();
    } else this.expect(";");
    const test = this.check(";") ? undefined : this.parseExpr();
    this.expect(";");
    const update = this.check(")") ? undefined : this.parseExpr();
    this.expect(")");
    const body = this.parseStmt();
    return { kind: "for", line, init, test, update, body };
  }

  private parseWhile(): Stmt {
    const line = this.expect("while").line;
    this.expect("(");
    const test = this.parseExpr();
    this.expect(")");
    const body = this.parseStmt();
    return { kind: "while", line, test, body };
  }

  private parseExpr(): Expr {
    return this.parseAssign();
  }

  private parseAssign(): Expr {
    const left = this.parseTernary();
    if (this.check("=") || this.check("+=") || this.check("-=") || this.check("*=") || this.check("/=")) {
      const op = this.peek().kind;
      const line = this.peek().line;
      this.i++;
      const right = this.parseAssign();
      return { kind: "assign", line, op, left, right };
    }
    return left;
  }

  private parseTernary(): Expr {
    const test = this.parseOr();
    if (!this.match("?")) return test;
    const then = this.parseExpr();
    this.expect(":");
    const otherwise = this.parseTernary();
    return { kind: "ternary", line: test.line, test, then, otherwise };
  }

  private parseOr(): Expr {
    return this.parseBinary(() => this.parseAnd(), ["||"]);
  }
  private parseAnd(): Expr {
    return this.parseBinary(() => this.parseBitOr(), ["&&"]);
  }
  private parseBitOr(): Expr {
    return this.parseBinary(() => this.parseBitXor(), ["|"]);
  }
  private parseBitXor(): Expr {
    return this.parseBinary(() => this.parseBitAnd(), ["^"]);
  }
  private parseBitAnd(): Expr {
    return this.parseBinary(() => this.parseEquality(), ["&"]);
  }
  private parseEquality(): Expr {
    return this.parseBinary(() => this.parseCompare(), ["==", "!="]);
  }
  private parseCompare(): Expr {
    return this.parseBinary(() => this.parseShift(), ["<", ">", "<=", ">="]);
  }
  private parseShift(): Expr {
    return this.parseBinary(() => this.parseAdd(), ["<<", ">>"]);
  }
  private parseAdd(): Expr {
    return this.parseBinary(() => this.parseMul(), ["+", "-"]);
  }
  private parseMul(): Expr {
    return this.parseBinary(() => this.parseUnary(), ["*", "/", "%"]);
  }

  private parseBinary(next: () => Expr, ops: string[]): Expr {
    let left = next();
    while (ops.includes(this.peek().kind)) {
      const op = this.peek().kind;
      const line = this.peek().line;
      this.i++;
      const right = next();
      left = { kind: "binary", line, op, left, right };
    }
    return left;
  }

  private parseUnary(): Expr {
    if (this.check("!") || this.check("-") || this.check("+") || this.check("~") || this.check("++") || this.check("--")) {
      const op = this.peek().kind;
      const line = this.peek().line;
      this.i++;
      return { kind: "unary", line, op, expr: this.parseUnary(), prefix: true };
    }
    if (this.check("(") && (TYPE_NAMES.has(this.tokens[this.i + 1]?.kind ?? "") || this.tokens[this.i + 1]?.kind === "const")) {
      const line = this.peek().line;
      this.i++;
      this.match("const");
      const type = this.tokens[this.i]?.value as TypeName;
      if (!TYPE_NAMES.has(type)) throw new ParseError(line, "Invalid cast");
      this.i++;
      this.expect(")");
      return { kind: "cast", line, type, expr: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      if (this.match(".")) {
        const field = this.expect("ident").value;
        expr = { kind: "member", line: this.prev().line, expr, field };
        continue;
      }
      if (this.match("(")) {
        const args: Expr[] = [];
        if (!this.check(")")) {
          do args.push(this.parseExpr());
          while (this.match(","));
        }
        this.expect(")");
        expr = { kind: "call", line: expr.line, callee: expr, args };
        continue;
      }
      if (this.check("++") || this.check("--")) {
        const op = this.peek().kind;
        const line = this.peek().line;
        this.i++;
        expr = { kind: "unary", line, op, expr, prefix: false };
        continue;
      }
      break;
    }
    return expr;
  }

  private parsePrimary(): Expr {
    const tok = this.peek();
    if (this.match("number")) {
      const raw = tok.value.replace(/[uUlL]$/, "");
      const value = raw.startsWith("0x") || raw.startsWith("0X") ? parseInt(raw, 16) : Number(raw);
      return { kind: "number", line: tok.line, value, integer: !raw.includes(".") };
    }
    if (this.match("true")) return { kind: "number", line: tok.line, value: 1, integer: true };
    if (this.match("false")) return { kind: "number", line: tok.line, value: 0, integer: true };
    if (this.match("ident")) return { kind: "ident", line: tok.line, name: tok.value };
    if (this.match("(")) {
      const expr = this.parseExpr();
      this.expect(")");
      return expr;
    }
    throw new ParseError(tok.line, `Unexpected token '${tok.value || tok.kind}'`);
  }

  private peek(): Token {
    return this.tokens[this.i];
  }
  private prev(): Token {
    return this.tokens[this.i - 1];
  }
  private check(kind: string): boolean {
    return this.peek().kind === kind;
  }
  private match(kind: string): boolean {
    if (!this.check(kind)) return false;
    this.i++;
    return true;
  }
  private expect(kind: string): Token {
    const tok = this.peek();
    if (tok.kind !== kind) throw new ParseError(tok.line, `Expected '${kind}', found '${tok.value || tok.kind}'`);
    this.i++;
    return tok;
  }
}

type Value = number | StructValue;

interface StructValue {
  struct: "AutoCommand" | "AutoState";
  fields: Record<string, number>;
}

interface VarSlot {
  type: TypeName;
  value: Value;
}

class BreakSignal {}
class ContinueSignal {}
class ReturnSignal {
  value: Value | undefined;
  constructor(value: Value | undefined) {
    this.value = value;
  }
}

function isStruct(value: Value): value is StructValue {
  return typeof value === "object" && value !== null && "struct" in value;
}

function asNumber(value: Value, line: number): number {
  if (typeof value === "number") return value;
  throw new RuntimeError(line, "Expected a number");
}

function truthy(value: Value): boolean {
  return isStruct(value) ? true : value !== 0;
}

function wrapType(type: TypeName, value: number): number {
  if (type === "bool") return value ? 1 : 0;
  if (type === "uint8_t") return value & 0xff;
  if (type === "uint16_t") return value & 0xffff;
  if (type === "uint32_t") return value >>> 0;
  if (type === "int16_t") return (value << 16) >> 16;
  if (type === "int" || type === "int32_t") return value | 0;
  return value;
}

function defaultValue(type: TypeName): Value {
  if (type === "AutoCommand") {
    return { struct: "AutoCommand", fields: { left: 0, right: 0, arm: 0, park_arm: 0 } };
  }
  if (type === "AutoState") {
    return { struct: "AutoState", fields: { now_ms: 0, since_ms: 0, vbat_mv: 0, batt: 0 } };
  }
  return 0;
}

function assignValue(type: TypeName, value: Value, line: number): Value {
  if (type === "AutoCommand" || type === "AutoState") {
    if (!isStruct(value) || value.struct !== type) throw new RuntimeError(line, `Expected ${type}`);
    return { struct: value.struct, fields: { ...value.fields } };
  }
  return wrapType(type, asNumber(value, line));
}

class Interpreter {
  private globals = new Map<string, VarSlot>();
  private steps = 0;
  diagnostics: Diagnostic[] = [];

  private program: Program;

  constructor(program: Program) {
    this.program = program;
    this.resetStatics();
  }

  resetStatics(): void {
    this.globals.clear();
    for (const decl of this.program.globals) {
      const value = decl.init ? this.eval(decl.init, new Map()) : defaultValue(decl.type);
      this.globals.set(decl.name, { type: decl.type, value: assignValue(decl.type, value, decl.line) });
    }
  }

  call(name: string, args: Value[]): Value | undefined {
    const fn = this.program.functions.get(name);
    if (!fn) throw new RuntimeError(1, `Missing function ${name}()`);
    this.steps = 0;
    const locals = new Map<string, VarSlot>();
    fn.params.forEach((param, i) => {
      locals.set(param.name, { type: param.type, value: assignValue(param.type, args[i] ?? defaultValue(param.type), fn.line) });
    });
    try {
      this.execBlock(fn.body, locals);
    } catch (err) {
      if (err instanceof ReturnSignal) return err.value;
      throw err;
    }
    return undefined;
  }

  private bump(line: number): void {
    this.steps++;
    if (this.steps > MAX_STEPS) {
      throw new RuntimeError(line, "Routine ran too long. auto_loop must finish quickly every 10 ms.");
    }
  }

  private execBlock(body: Stmt[], locals: Map<string, VarSlot>): void {
    const scope = new Map(locals);
    for (const stmt of body) this.exec(stmt, scope);
  }

  private exec(stmt: Stmt, locals: Map<string, VarSlot>): void {
    this.bump(stmt.line);
    if (stmt.kind === "empty") return;
    if (stmt.kind === "block") {
      this.execBlock(stmt.body as Stmt[], locals);
      return;
    }
    if (stmt.kind === "decl") {
      const type = stmt.type as TypeName;
      for (const decl of stmt.decls as { name: string; init?: Expr }[]) {
        const value = decl.init ? this.eval(decl.init, locals) : defaultValue(type);
        locals.set(decl.name, { type, value: this.coerceInit(type, value, decl.init, stmt.line) });
      }
      return;
    }
    if (stmt.kind === "expr") {
      this.eval(stmt.expr as Expr, locals);
      return;
    }
    if (stmt.kind === "if") {
      if (truthy(this.eval(stmt.test as Expr, locals))) this.exec(stmt.then as Stmt, locals);
      else if (stmt.otherwise) this.exec(stmt.otherwise as Stmt, locals);
      return;
    }
    if (stmt.kind === "while") {
      let n = 0;
      while (truthy(this.eval(stmt.test as Expr, locals))) {
        if (++n > MAX_LOOP) throw new RuntimeError(stmt.line, "Loop ran too many times. Use s.since_ms instead of spinning.");
        try {
          this.exec(stmt.body as Stmt, locals);
        } catch (err) {
          if (err instanceof ContinueSignal) continue;
          if (err instanceof BreakSignal) break;
          throw err;
        }
      }
      return;
    }
    if (stmt.kind === "for") {
      const scope = new Map(locals);
      if (stmt.init) this.exec(stmt.init as Stmt, scope);
      let n = 0;
      while (!stmt.test || truthy(this.eval(stmt.test as Expr, scope))) {
        if (++n > MAX_LOOP) throw new RuntimeError(stmt.line, "Loop ran too many times. Use s.since_ms instead of spinning.");
        try {
          this.exec(stmt.body as Stmt, scope);
        } catch (err) {
          if (err instanceof BreakSignal) break;
          if (!(err instanceof ContinueSignal)) throw err;
        }
        if (stmt.update) this.eval(stmt.update as Expr, scope);
      }
      return;
    }
    if (stmt.kind === "switch") {
      const value = asNumber(this.eval(stmt.value as Expr, locals), stmt.line);
      const cases = stmt.cases as { test?: Expr; body: Stmt[] }[];
      let start = cases.findIndex((c) => c.test && asNumber(this.eval(c.test, locals), stmt.line) === value);
      if (start < 0) start = cases.findIndex((c) => !c.test);
      if (start < 0) return;
      try {
        for (let i = start; i < cases.length; i++) {
          for (const inner of cases[i].body) this.exec(inner, locals);
        }
      } catch (err) {
        if (!(err instanceof BreakSignal)) throw err;
      }
      return;
    }
    if (stmt.kind === "return") {
      throw new ReturnSignal(stmt.value ? this.eval(stmt.value as Expr, locals) : undefined);
    }
    if (stmt.kind === "break") throw new BreakSignal();
    if (stmt.kind === "continue") throw new ContinueSignal();
    throw new RuntimeError(stmt.line, `Unsupported statement ${stmt.kind}`);
  }

  private coerceInit(type: TypeName, value: Value, init: Expr | undefined, line: number): Value {
    if (init?.kind === "aggregate" && (type === "AutoCommand" || type === "AutoState")) {
      return this.aggregate(type, init, line);
    }
    return assignValue(type, value, line);
  }

  private aggregate(type: "AutoCommand" | "AutoState", init: Expr, localsOrLine: Map<string, VarSlot> | number): StructValue {
    const line = typeof localsOrLine === "number" ? localsOrLine : init.line;
    const locals = typeof localsOrLine === "number" ? new Map<string, VarSlot>() : localsOrLine;
    const items = (init.items as Expr[]).map((item) => asNumber(this.eval(item, locals), item.line));
    if (type === "AutoCommand") {
      return {
        struct: "AutoCommand",
        fields: {
          left: items[0] ?? 0,
          right: items[1] ?? 0,
          arm: items[2] ?? 0,
          park_arm: items[3] ? 1 : 0,
        },
      };
    }
    return {
      struct: "AutoState",
      fields: {
        now_ms: items[0] ?? 0,
        since_ms: items[1] ?? 0,
        vbat_mv: items[2] ?? 0,
        batt: items[3] ?? 0,
      },
    };
    void line;
  }

  private lookup(name: string, locals: Map<string, VarSlot>, line: number): VarSlot {
    const local = locals.get(name) ?? this.globals.get(name);
    if (!local) throw new RuntimeError(line, `Unknown name '${name}'`);
    return local;
  }

  private eval(expr: Expr, locals: Map<string, VarSlot>): Value {
    this.bump(expr.line);
    if (expr.kind === "number") return expr.value as number;
    if (expr.kind === "ident") return this.lookup(expr.name as string, locals, expr.line).value;
    if (expr.kind === "aggregate") {
      return this.aggregate("AutoCommand", expr, locals);
    }
    if (expr.kind === "member") {
      const base = this.eval(expr.expr as Expr, locals);
      if (!isStruct(base)) throw new RuntimeError(expr.line, "Member access needs a struct");
      const field = expr.field as string;
      if (!(field in base.fields)) throw new RuntimeError(expr.line, `Unknown field '${field}'`);
      return base.fields[field];
    }
    if (expr.kind === "unary") {
      const op = expr.op as string;
      if (op === "++" || op === "--") {
        const current = asNumber(this.eval(expr.expr as Expr, locals), expr.line);
        const next = current + (op === "++" ? 1 : -1);
        this.assign(expr.expr as Expr, next, locals);
        return expr.prefix ? next : current;
      }
      const value = asNumber(this.eval(expr.expr as Expr, locals), expr.line);
      if (op === "!") return value ? 0 : 1;
      if (op === "-") return -value;
      if (op === "+") return value;
      if (op === "~") return ~value;
    }
    if (expr.kind === "cast") {
      const type = expr.type as TypeName;
      if (type === "void") {
        this.eval(expr.expr as Expr, locals);
        return 0;
      }
      return wrapType(type, asNumber(this.eval(expr.expr as Expr, locals), expr.line));
    }
    if (expr.kind === "binary") {
      const op = expr.op as string;
      if (op === "&&") return truthy(this.eval(expr.left as Expr, locals)) && truthy(this.eval(expr.right as Expr, locals)) ? 1 : 0;
      if (op === "||") return truthy(this.eval(expr.left as Expr, locals)) || truthy(this.eval(expr.right as Expr, locals)) ? 1 : 0;
      const left = asNumber(this.eval(expr.left as Expr, locals), expr.line);
      const right = asNumber(this.eval(expr.right as Expr, locals), expr.line);
      if (op === "+") return left + right;
      if (op === "-") return left - right;
      if (op === "*") return left * right;
      if (op === "/") {
        if (right === 0) throw new RuntimeError(expr.line, "Division by zero");
        const bothInt = Number.isInteger(left) && Number.isInteger(right);
        return bothInt ? Math.trunc(left / right) : left / right;
      }
      if (op === "%") return left % right;
      if (op === "==") return left === right ? 1 : 0;
      if (op === "!=") return left !== right ? 1 : 0;
      if (op === "<") return left < right ? 1 : 0;
      if (op === ">") return left > right ? 1 : 0;
      if (op === "<=") return left <= right ? 1 : 0;
      if (op === ">=") return left >= right ? 1 : 0;
      if (op === "&") return left & right;
      if (op === "|") return left | right;
      if (op === "^") return left ^ right;
      if (op === "<<") return left << right;
      if (op === ">>") return left >> right;
    }
    if (expr.kind === "ternary") {
      return truthy(this.eval(expr.test as Expr, locals))
        ? this.eval(expr.then as Expr, locals)
        : this.eval(expr.otherwise as Expr, locals);
    }
    if (expr.kind === "assign") {
      let right = this.eval(expr.right as Expr, locals);
      const op = expr.op as string;
      if (op !== "=") {
        const current = asNumber(this.eval(expr.left as Expr, locals), expr.line);
        const rhs = asNumber(right, expr.line);
        if (op === "+=") right = current + rhs;
        if (op === "-=") right = current - rhs;
        if (op === "*=") right = current * rhs;
        if (op === "/=") right = current / rhs;
      }
      this.assign(expr.left as Expr, right, locals);
      return right;
    }
    if (expr.kind === "call") {
      return this.callExpr(expr, locals);
    }
    throw new RuntimeError(expr.line, `Unsupported expression ${expr.kind}`);
  }

  private assign(target: Expr, value: Value, locals: Map<string, VarSlot>): void {
    if (target.kind === "ident") {
      const slot = this.lookup(target.name as string, locals, target.line);
      slot.value = assignValue(slot.type, value, target.line);
      return;
    }
    if (target.kind === "member") {
      const baseExpr = target.expr as Expr;
      const field = target.field as string;
      const base = this.eval(baseExpr, locals);
      if (!isStruct(base)) throw new RuntimeError(target.line, "Member assignment needs a struct");
      if (!(field in base.fields)) throw new RuntimeError(target.line, `Unknown field '${field}'`);
      base.fields[field] = field === "park_arm" ? (truthy(value) ? 1 : 0) : asNumber(value, target.line);
      return;
    }
    throw new RuntimeError(target.line, "Invalid assignment target");
  }

  private callExpr(expr: Expr, locals: Map<string, VarSlot>): Value {
    const callee = expr.callee as Expr;
    if (callee.kind !== "ident") throw new RuntimeError(expr.line, "Only named functions can be called");
    const name = callee.name as string;
    const args = (expr.args as Expr[]).map((arg) => this.eval(arg, locals));

    if (name === "delay" || name === "delayMicroseconds") {
      throw new RuntimeError(
        expr.line,
        "delay() is not allowed. auto_loop runs every 10 ms; use s.since_ms for timing.",
      );
    }

    const builtin = new Set(["constrain", "min", "max", "abs", "fabs", "map", "sin", "cos", "millis"]);
    if (builtin.has(name)) {
      const nums = args.map((arg) => asNumber(arg, expr.line));
      if (name === "constrain") return Math.min(Math.max(nums[0], nums[1]), nums[2]);
      if (name === "min") return Math.min(nums[0], nums[1]);
      if (name === "max") return Math.max(nums[0], nums[1]);
      if (name === "abs") return Math.abs(nums[0] | 0);
      if (name === "fabs") return Math.abs(nums[0]);
      if (name === "map") {
        const [x, inMin, inMax, outMin, outMax] = nums;
        if (inMax === inMin) return outMin;
        return Math.trunc(((x - inMin) * (outMax - outMin)) / (inMax - inMin) + outMin);
      }
      if (name === "sin") return Math.sin(nums[0]);
      if (name === "cos") return Math.cos(nums[0]);
      return 0;
    }

    const result = this.call(name, args);
    return result ?? 0;
  }
}

function commandFromValue(value: Value | undefined, line: number): AutoCommand {
  if (!value || !isStruct(value) || value.struct !== "AutoCommand") {
    throw new RuntimeError(line, "auto_loop must return an AutoCommand");
  }
  return {
    left: value.fields.left,
    right: value.fields.right,
    arm: value.fields.arm,
    park_arm: Boolean(value.fields.park_arm),
  };
}

function stateValue(state: AutoState): StructValue {
  return {
    struct: "AutoState",
    fields: {
      now_ms: state.now_ms,
      since_ms: state.since_ms,
      vbat_mv: state.vbat_mv,
      batt: state.batt,
    },
  };
}

function scanDelay(source: string, diagnostics: Diagnostic[]): void {
  const lines = stripComments(source).split("\n");
  lines.forEach((line, i) => {
    if (/\bdelay(Microseconds)?\s*\(/.test(line)) {
      diagnostics.push({
        line: i + 1,
        message: "delay() is not allowed. auto_loop runs every 10 ms; use s.since_ms for timing.",
        severity: "warning",
      });
    }
  });
}

export function compileAutonomous(source: string, options: CompileOptions = {}): CompiledRoutine {
  const diagnostics: Diagnostic[] = [];
  scanDelay(source, diagnostics);

  const fail = (line: number, message: string): CompiledRoutine => {
    diagnostics.push({ line, message, severity: "error" });
    return {
      diagnostics,
      ok: false,
      runBegin: () => undefined,
      runLoop: () => ({ ...SAFE_COMMAND }),
      runEnd: () => undefined,
      resetStatics: () => undefined,
    };
  };

  let program: Program;
  try {
    const processed = preprocess(source, options, diagnostics);
    if (diagnostics.some((d) => d.severity === "error")) {
      return fail(diagnostics.find((d) => d.severity === "error")!.line, diagnostics.find((d) => d.severity === "error")!.message);
    }
    program = new Parser(tokenize(processed)).parse();
  } catch (err) {
    if (err instanceof ParseError) return fail(err.line, err.message);
    return fail(1, err instanceof Error ? err.message : "Could not parse autonomous.cpp");
  }

  for (const needed of ["auto_begin", "auto_loop", "auto_end"]) {
    if (!program.functions.has(needed)) return fail(1, `Missing ${needed}()`);
  }

  const interpreter = new Interpreter(program);
  const wrap = (fn: () => void) => {
    try {
      fn();
    } catch (err) {
      if (err instanceof RuntimeError) {
        diagnostics.push({ line: err.line, message: err.message, severity: "error" });
      } else {
        diagnostics.push({ line: 1, message: err instanceof Error ? err.message : "Runtime error", severity: "error" });
      }
    }
  };

  return {
    diagnostics,
    ok: true,
    resetStatics: () => interpreter.resetStatics(),
    runBegin: () => wrap(() => interpreter.call("auto_begin", [])),
    runEnd: () => wrap(() => interpreter.call("auto_end", [])),
    runLoop: (state) => {
      try {
        const value = interpreter.call("auto_loop", [stateValue(state)]);
        return commandFromValue(value, program.functions.get("auto_loop")?.line ?? 1);
      } catch (err) {
        if (err instanceof RuntimeError) {
          diagnostics.push({ line: err.line, message: err.message, severity: "error" });
        } else {
          diagnostics.push({
            line: 1,
            message: err instanceof Error ? err.message : "Runtime error",
            severity: "error",
          });
        }
        return { ...SAFE_COMMAND };
      }
    },
  };
}

export function formatDiagnostics(diagnostics: Diagnostic[]): string {
  if (!diagnostics.length) return "Syntax check passed.";
  return diagnostics
    .map((d) => `${d.severity === "error" ? "Error" : "Warning"} line ${d.line}: ${d.message}`)
    .join("\n");
}

export { BattState };
