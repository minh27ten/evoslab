export const MAX_RULE_CODE_LENGTH = 2000;
export const MAX_PARSE_DEPTH = 48;
export const DEFAULT_MAX_OPS_PER_CALL = 512;
export const MAX_SANDBOX_ARRAY_LEN = 32;

export const ALLOWED_MATH_PROPERTIES: ReadonlySet<string> = new Set([
  'sin',
  'cos',
  'tan',
  'tanh',
  'abs',
  'min',
  'max',
  'sqrt',
  'pow',
  'exp',
  'log',
  'floor',
  'ceil',
  'round',
  'sign',
  'PI',
  'E',
]);

export const ALLOWED_MATH_METHODS: ReadonlySet<string> = new Set([
  'sin',
  'cos',
  'tan',
  'tanh',
  'abs',
  'min',
  'max',
  'sqrt',
  'pow',
  'exp',
  'log',
  'floor',
  'ceil',
  'round',
  'sign',
]);

export const ALLOWED_CTX_PROPERTIES: ReadonlySet<string> = new Set([
  'tick',
  'population',
  'meanNutrients',
  'meanPheromones',
  'meanHazard',
  'herbivoreRatio',
  'carnivoreRatio',
  'objectInteractions',
]);

export const FORBIDDEN_IDENTIFIERS: ReadonlySet<string> = new Set([
  'eval',
  'Function',
  'AsyncFunction',
  'GeneratorFunction',
  'constructor',
  '__proto__',
  'prototype',
  'globalThis',
  'global',
  'window',
  'self',
  'document',
  'process',
  'require',
  'module',
  'exports',
  'import',
  'fs',
  'vm',
  'child_process',
  'worker_threads',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'Proxy',
  'Reflect',
  'Object',
  'Array',
  'Promise',
  'setTimeout',
  'setInterval',
  'Buffer',
  'Deno',
  'Bun',
]);

export const FORBIDDEN_KEYWORDS: ReadonlySet<string> = new Set([
  'for',
  'do',
  'switch',
  'try',
  'catch',
  'finally',
  'throw',
  'class',
  'import',
  'export',
  'with',
  'debugger',
  'new',
  'delete',
  'typeof',
  'void',
  'in',
  'instanceof',
  'async',
  'await',
  'yield',
]);

export const RESERVED_STATEMENT_KEYWORDS: ReadonlySet<string> = new Set([
  'var',
  'let',
  'const',
  'if',
  'else',
  'return',
  'while',
  'function',
  'true',
  'false',
  'null',
  'this',
]);

export const ALLOWED_NODE_TYPES: ReadonlySet<string> = new Set([
  'Program',
  'FunctionDeclaration',
  'BlockStatement',
  'ReturnStatement',
  'VariableDeclaration',
  'VariableDeclarator',
  'ExpressionStatement',
  'IfStatement',
  'EmptyStatement',
  'Identifier',
  'Literal',
  'ObjectExpression',
  'Property',
  'ArrayExpression',
  'BinaryExpression',
  'LogicalExpression',
  'UnaryExpression',
  'ConditionalExpression',
  'ParenthesizedExpression',
  'MemberExpression',
  'CallExpression',
  'AssignmentExpression',
]);

export type TokenKind = 'number' | 'string' | 'ident' | 'punct' | 'regex' | 'eof';

export interface Token {
  kind: TokenKind;
  value: string;
  pos: number;
}

export class SyntaxParseError extends Error {
  readonly securityReason?: 'ast_security_violation';

  constructor(message: string, securityReason?: 'ast_security_violation') {
    super(message);
    this.securityReason = securityReason;
  }
}

function isIdentStart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 36;
}

function isIdentPart(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return isIdentStart(ch) || (c >= 48 && c <= 57);
}

function isDigit(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return c >= 48 && c <= 57;
}

function canPrecedeRegex(prev: Token | null): boolean {
  if (!prev) return true;
  if (prev.kind === 'punct') {
    return prev.value !== ')' && prev.value !== ']';
  }
  if (prev.kind === 'ident') {
    return (
      prev.value === 'return' ||
      prev.value === 'else' ||
      prev.value === 'throw' ||
      prev.value === 'typeof' ||
      prev.value === 'void' ||
      prev.value === 'delete' ||
      prev.value === 'in' ||
      prev.value === 'instanceof'
    );
  }
  return false;
}

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const len = source.length;
  let i = 0;

  while (i < len) {
    const ch = source[i];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i++;
      continue;
    }

    // Block comment
    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      let closed = false;
      while (i + 1 < len) {
        if (source[i] === '*' && source[i + 1] === '/') {
          i += 2;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) throw new SyntaxParseError('Unterminated block comment');
      continue;
    }

    // Possible RegExp literal
    const prev = tokens.length > 0 ? tokens[tokens.length - 1] : null;
    if (ch === '/' && canPrecedeRegex(prev)) {
      const start = i;
      i++;
      let inClass = false;
      let closed = false;
      while (i < len) {
        const c = source[i];
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          if (i + 1 >= len) break;
          const nextCh = source[i + 1];
          if (nextCh === '\n' || nextCh === '\r') break;
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i++;
          while (i < len && isIdentPart(source[i])) i++;
          closed = true;
          break;
        }
        i++;
      }
      if (!closed) {
        throw new SyntaxParseError('Unterminated regular expression literal');
      }
      tokens.push({ kind: 'regex', value: source.slice(start, i), pos: start });
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const start = i;
      i++;
      let out = '';
      let closed = false;
      while (i < len) {
        const c = source[i];
        if (c === '\n' || c === '\r') break;
        if (c === '\\') {
          i++;
          if (i >= len) break;
          const esc = source[i];
          if (esc === 'n') out += '\n';
          else if (esc === 't') out += '\t';
          else if (esc === 'r') out += '\r';
          else out += esc;
          i++;
          continue;
        }
        if (c === quote) {
          i++;
          closed = true;
          break;
        }
        out += c;
        i++;
      }
      if (!closed) {
        throw new SyntaxParseError('Unterminated string literal');
      }
      tokens.push({ kind: 'string', value: out, pos: start });
      continue;
    }

    if (ch === '`') {
      throw new SyntaxParseError('Template literals are not allowed in sandbox rules', 'ast_security_violation');
    }

    // Number literal
    if (isDigit(ch) || (ch === '.' && i + 1 < len && isDigit(source[i + 1]))) {
      const start = i;
      if (ch === '0' && (source[i + 1] === 'x' || source[i + 1] === 'X')) {
        i += 2;
        if (i >= len || !/[0-9a-fA-F]/.test(source[i])) {
          throw new SyntaxParseError('Malformed hexadecimal literal');
        }
        while (i < len && /[0-9a-fA-F]/.test(source[i])) i++;
      } else {
        while (i < len && isDigit(source[i])) i++;
        if (source[i] === '.') {
          i++;
          while (i < len && isDigit(source[i])) i++;
        }
        if (source[i] === 'e' || source[i] === 'E') {
          i++;
          if (source[i] === '+' || source[i] === '-') i++;
          if (i >= len || !isDigit(source[i])) {
            throw new SyntaxParseError('Malformed exponent in numeric literal');
          }
          while (i < len && isDigit(source[i])) i++;
        }
      }
      tokens.push({ kind: 'number', value: source.slice(start, i), pos: start });
      continue;
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < len && isIdentPart(source[i])) i++;
      tokens.push({ kind: 'ident', value: source.slice(start, i), pos: start });
      continue;
    }

    // Multi-char operators
    const three = source.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      tokens.push({ kind: 'punct', value: three, pos: i });
      i += 3;
      continue;
    }
    const two = source.slice(i, i + 2);
    if (
      two === '==' ||
      two === '!=' ||
      two === '<=' ||
      two === '>=' ||
      two === '&&' ||
      two === '||' ||
      two === '=>' ||
      two === '++' ||
      two === '--'
    ) {
      tokens.push({ kind: 'punct', value: two, pos: i });
      i += 2;
      continue;
    }

    // Single-char punctuation
    if ('(){}[];:,.?+-*/%!<>=&|'.includes(ch)) {
      tokens.push({ kind: 'punct', value: ch, pos: i });
      i++;
      continue;
    }

    throw new SyntaxParseError(`Unexpected character '${ch}' at offset ${i}`);
  }

  tokens.push({ kind: 'eof', value: '', pos: len });
  return tokens;
}
