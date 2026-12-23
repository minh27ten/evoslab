import {
  FORBIDDEN_KEYWORDS,
  MAX_PARSE_DEPTH,
  RESERVED_STATEMENT_KEYWORDS,
  SyntaxParseError,
  type Token,
  type TokenKind,
  tokenize,
} from './RuleTokenizer.ts';

export interface AstProgram {
  type: 'Program';
  body: AstStmt[];
}

export interface AstIdentifier {
  type: 'Identifier';
  name: string;
}

export interface AstLiteral {
  type: 'Literal';
  value: number | string | boolean | null;
  regex?: boolean;
}

export interface AstThisExpression {
  type: 'ThisExpression';
}

export interface AstArrayExpression {
  type: 'ArrayExpression';
  elements: AstExpr[];
}

export interface AstProperty {
  type: 'Property';
  keyName: string;
  computed: boolean;
  value: AstExpr;
}

export interface AstObjectExpression {
  type: 'ObjectExpression';
  properties: AstProperty[];
}

export interface AstParenthesizedExpression {
  type: 'ParenthesizedExpression';
  expression: AstExpr;
}

export interface AstMemberExpression {
  type: 'MemberExpression';
  object: AstExpr;
  property: AstExpr;
  computed: boolean;
}

export interface AstCallExpression {
  type: 'CallExpression';
  callee: AstExpr;
  arguments: AstExpr[];
}

export interface AstUnaryExpression {
  type: 'UnaryExpression';
  operator: '-' | '+' | '!';
  argument: AstExpr;
}

export interface AstBinaryExpression {
  type: 'BinaryExpression';
  operator: string;
  left: AstExpr;
  right: AstExpr;
}

export interface AstLogicalExpression {
  type: 'LogicalExpression';
  operator: '&&' | '||';
  left: AstExpr;
  right: AstExpr;
}

export interface AstConditionalExpression {
  type: 'ConditionalExpression';
  test: AstExpr;
  consequent: AstExpr;
  alternate: AstExpr;
}

export interface AstAssignmentExpression {
  type: 'AssignmentExpression';
  left: AstExpr;
  right: AstExpr;
}

export type AstExpr =
  | AstIdentifier
  | AstLiteral
  | AstThisExpression
  | AstArrayExpression
  | AstObjectExpression
  | AstParenthesizedExpression
  | AstMemberExpression
  | AstCallExpression
  | AstUnaryExpression
  | AstBinaryExpression
  | AstLogicalExpression
  | AstConditionalExpression
  | AstAssignmentExpression;

export interface AstBlockStatement {
  type: 'BlockStatement';
  body: AstStmt[];
}

export interface AstFunctionDeclaration {
  type: 'FunctionDeclaration';
  id: AstIdentifier;
  params: AstIdentifier[];
  body: AstBlockStatement;
}

export interface AstVariableDeclarator {
  type: 'VariableDeclarator';
  id: AstIdentifier;
  init: AstExpr | null;
}

export interface AstVariableDeclaration {
  type: 'VariableDeclaration';
  kind: 'var' | 'let' | 'const';
  declarations: AstVariableDeclarator[];
}

export interface AstReturnStatement {
  type: 'ReturnStatement';
  argument: AstExpr | null;
}

export interface AstIfStatement {
  type: 'IfStatement';
  test: AstExpr;
  consequent: AstStmt;
  alternate: AstStmt | null;
}

export interface AstWhileStatement {
  type: 'WhileStatement';
  test: AstExpr;
  body: AstStmt;
}

export interface AstExpressionStatement {
  type: 'ExpressionStatement';
  expression: AstExpr;
}

export interface AstEmptyStatement {
  type: 'EmptyStatement';
}

export type AstStmt =
  | AstBlockStatement
  | AstFunctionDeclaration
  | AstVariableDeclaration
  | AstReturnStatement
  | AstIfStatement
  | AstWhileStatement
  | AstExpressionStatement
  | AstEmptyStatement;

export class RuleParser {
  private readonly tokens: Token[];
  private cursor = 0;
  private depth = 0;

  constructor(tokens: Token[]) {
    this.tokens = tokens;
  }

  private withDepth<T>(fn: () => T): T {
    this.depth += 1;
    if (this.depth > MAX_PARSE_DEPTH) {
      this.depth -= 1;
      throw new SyntaxParseError(
        `Rule nesting exceeds maximum allowed depth (${MAX_PARSE_DEPTH})`,
        'ast_security_violation',
      );
    }
    try {
      return fn();
    } finally {
      this.depth -= 1;
    }
  }

  private peek(): Token {
    return this.tokens[this.cursor] ?? this.tokens[this.tokens.length - 1];
  }

  private advance(): Token {
    const t = this.peek();
    if (t.kind !== 'eof') this.cursor++;
    return t;
  }

  private match(kind: TokenKind, value?: string): boolean {
    const t = this.peek();
    if (t.kind !== kind) return false;
    if (value !== undefined && t.value !== value) return false;
    this.advance();
    return true;
  }

  private expect(kind: TokenKind, value?: string): Token {
    const t = this.peek();
    if (t.kind !== kind || (value !== undefined && t.value !== value)) {
      throw new SyntaxParseError(
        `Unexpected token '${t.value || 'EOF'}' (expected ${value ?? kind})`,
      );
    }
    return this.advance();
  }

  private expectIdentifierName(): Token {
    const t = this.expect('ident');
    if (FORBIDDEN_KEYWORDS.has(t.value)) {
      throw new SyntaxParseError(
        `Disallowed keyword '${t.value}' as identifier`,
        'ast_security_violation',
      );
    }
    if (RESERVED_STATEMENT_KEYWORDS.has(t.value)) {
      throw new SyntaxParseError(`Unexpected reserved word '${t.value}'`);
    }
    return t;
  }

  private consumeOptionalSemicolon(): void {
    this.match('punct', ';');
  }

  parseProgram(): AstProgram {
    const body: AstStmt[] = [];
    while (this.peek().kind !== 'eof') {
      body.push(this.parseStatement());
    }
    return { type: 'Program', body };
  }

  private parseStatement(): AstStmt {
    return this.withDepth(() => {
      const t = this.peek();
      if (t.kind === 'punct' && t.value === ';') {
        this.advance();
        return { type: 'EmptyStatement' };
      }
      if (t.kind === 'punct' && t.value === '{') {
        return this.parseBlock();
      }
      if (t.kind === 'ident') {
        if (t.value === 'function') {
          return this.parseFunctionDeclaration();
        }
        if (t.value === 'var' || t.value === 'let' || t.value === 'const') {
          return this.parseVariableDeclaration();
        }
        if (t.value === 'return') {
          return this.parseReturnStatement();
        }
        if (t.value === 'if') {
          return this.parseIfStatement();
        }
        if (t.value === 'while') {
          return this.parseWhileStatement();
        }
        if (FORBIDDEN_KEYWORDS.has(t.value)) {
          throw new SyntaxParseError(
            `Disallowed keyword '${t.value}' in sandbox rule`,
            'ast_security_violation',
          );
        }
      }
      const expr = this.parseExpression();
      this.consumeOptionalSemicolon();
      return { type: 'ExpressionStatement', expression: expr };
    });
  }

  private parseBlock(): AstBlockStatement {
    this.expect('punct', '{');
    const body: AstStmt[] = [];
    while (!(this.peek().kind === 'punct' && this.peek().value === '}')) {
      if (this.peek().kind === 'eof') {
        throw new SyntaxParseError('Unexpected end of input inside block');
      }
      body.push(this.parseStatement());
    }
    this.expect('punct', '}');
    return { type: 'BlockStatement', body };
  }

  private parseFunctionDeclaration(): AstFunctionDeclaration {
    this.expect('ident', 'function');
    const idTok = this.expectIdentifierName();
    this.expect('punct', '(');
    const params: AstIdentifier[] = [];
    while (!(this.peek().kind === 'punct' && this.peek().value === ')')) {
      const pTok = this.expectIdentifierName();
      params.push({ type: 'Identifier', name: pTok.value });
      if (!this.match('punct', ',')) break;
    }
    this.expect('punct', ')');
    const body = this.parseBlock();
    return {
      type: 'FunctionDeclaration',
      id: { type: 'Identifier', name: idTok.value },
      params,
      body,
    };
  }

  private parseVariableDeclaration(): AstVariableDeclaration {
    const kw = this.advance().value as 'var' | 'let' | 'const';
    const declarations: AstVariableDeclarator[] = [];
    while (true) {
      const idTok = this.expectIdentifierName();
      let init: AstExpr | null = null;
      if (this.match('punct', '=')) {
        init = this.parseExpression();
      }
      declarations.push({
        type: 'VariableDeclarator',
        id: { type: 'Identifier', name: idTok.value },
        init,
      });
      if (!this.match('punct', ',')) break;
    }
    this.consumeOptionalSemicolon();
    return { type: 'VariableDeclaration', kind: kw, declarations };
  }

  private parseReturnStatement(): AstReturnStatement {
    this.expect('ident', 'return');
    const next = this.peek();
    if (next.kind === 'eof' || (next.kind === 'punct' && (next.value === ';' || next.value === '}'))) {
      this.consumeOptionalSemicolon();
      return { type: 'ReturnStatement', argument: null };
    }
    const argument = this.parseExpression();
    this.consumeOptionalSemicolon();
    return { type: 'ReturnStatement', argument };
  }

  private parseIfStatement(): AstIfStatement {
    this.expect('ident', 'if');
    this.expect('punct', '(');
    const test = this.parseExpression();
    this.expect('punct', ')');
    const consequent = this.parseStatement();
    if (consequent.type === 'VariableDeclaration' && consequent.kind !== 'var') {
      throw new SyntaxParseError('Lexical declaration cannot appear in a single-statement context');
    }
    let alternate: AstStmt | null = null;
    if (this.peek().kind === 'ident' && this.peek().value === 'else') {
      this.advance();
      alternate = this.parseStatement();
      if (alternate.type === 'VariableDeclaration' && alternate.kind !== 'var') {
        throw new SyntaxParseError('Lexical declaration cannot appear in a single-statement context');
      }
    }
    return { type: 'IfStatement', test, consequent, alternate };
  }

  private parseWhileStatement(): AstWhileStatement {
    this.expect('ident', 'while');
    this.expect('punct', '(');
    const test = this.parseExpression();
    this.expect('punct', ')');
    const body = this.parseStatement();
    if (body.type === 'VariableDeclaration' && body.kind !== 'var') {
      throw new SyntaxParseError('Lexical declaration cannot appear in a single-statement context');
    }
    return { type: 'WhileStatement', test, body };
  }

  private parseExpression(): AstExpr {
    return this.parseAssignment();
  }

  private parseAssignment(): AstExpr {
    const left = this.parseConditional();
    if (this.match('punct', '=')) {
      const right = this.withDepth(() => this.parseAssignment());
      return { type: 'AssignmentExpression', left, right };
    }
    return left;
  }

  private parseConditional(): AstExpr {
    const test = this.parseLogicalOr();
    if (this.match('punct', '?')) {
      return this.withDepth(() => {
        const consequent = this.parseExpression();
        this.expect('punct', ':');
        const alternate = this.parseConditional();
        return { type: 'ConditionalExpression', test, consequent, alternate };
      });
    }
    return test;
  }

  private parseLogicalOr(): AstExpr {
    let expr = this.parseLogicalAnd();
    while (this.match('punct', '||')) {
      const right = this.parseLogicalAnd();
      expr = { type: 'LogicalExpression', operator: '||', left: expr, right };
    }
    return expr;
  }

  private parseLogicalAnd(): AstExpr {
    let expr = this.parseEquality();
    while (this.match('punct', '&&')) {
      const right = this.parseEquality();
      expr = { type: 'LogicalExpression', operator: '&&', left: expr, right };
    }
    return expr;
  }

  private parseEquality(): AstExpr {
    let expr = this.parseRelational();
    while (
      this.peek().kind === 'punct' &&
      (this.peek().value === '===' ||
        this.peek().value === '!==' ||
        this.peek().value === '==' ||
        this.peek().value === '!=')
    ) {
      const operator = this.advance().value;
      const right = this.parseRelational();
      expr = { type: 'BinaryExpression', operator, left: expr, right };
    }
    return expr;
  }

  private parseRelational(): AstExpr {
    let expr = this.parseAdditive();
    while (
      this.peek().kind === 'punct' &&
      (this.peek().value === '<' ||
        this.peek().value === '<=' ||
        this.peek().value === '>' ||
        this.peek().value === '>=')
    ) {
      const operator = this.advance().value;
      const right = this.parseAdditive();
      expr = { type: 'BinaryExpression', operator, left: expr, right };
    }
    return expr;
  }

  private parseAdditive(): AstExpr {
    let expr = this.parseMultiplicative();
    while (
      this.peek().kind === 'punct' &&
      (this.peek().value === '+' || this.peek().value === '-')
    ) {
      const operator = this.advance().value;
      const right = this.parseMultiplicative();
      expr = { type: 'BinaryExpression', operator, left: expr, right };
    }
    return expr;
  }

  private parseMultiplicative(): AstExpr {
    let expr = this.parseUnary();
    while (
      this.peek().kind === 'punct' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const operator = this.advance().value;
      const right = this.parseUnary();
      expr = { type: 'BinaryExpression', operator, left: expr, right };
    }
    return expr;
  }

  private parseUnary(): AstExpr {
    if (
      this.peek().kind === 'punct' &&
      (this.peek().value === '++' || this.peek().value === '--')
    ) {
      throw new SyntaxParseError(`Update operator '${this.peek().value}' is not allowed`);
    }
    if (
      this.peek().kind === 'punct' &&
      (this.peek().value === '-' || this.peek().value === '+' || this.peek().value === '!')
    ) {
      const operator = this.advance().value as '-' | '+' | '!';
      return {
        type: 'UnaryExpression',
        operator,
        argument: this.withDepth(() => this.parseUnary()),
      };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): AstExpr {
    let expr = this.parsePrimary();
    while (true) {
      if (
        this.peek().kind === 'punct' &&
        (this.peek().value === '++' || this.peek().value === '--')
      ) {
        throw new SyntaxParseError(`Update operator '${this.peek().value}' is not allowed`);
      }
      if (this.match('punct', '.')) {
        const propTok = this.expect('ident');
        expr = {
          type: 'MemberExpression',
          object: expr,
          property: { type: 'Identifier', name: propTok.value },
          computed: false,
        };
      } else if (this.match('punct', '[')) {
        const prop = this.withDepth(() => this.parseExpression());
        this.expect('punct', ']');
        expr = {
          type: 'MemberExpression',
          object: expr,
          property: prop,
          computed: true,
        };
      } else if (this.match('punct', '(')) {
        const args = this.withDepth(() => {
          const items: AstExpr[] = [];
          while (!(this.peek().kind === 'punct' && this.peek().value === ')')) {
            items.push(this.parseExpression());
            if (!this.match('punct', ',')) break;
          }
          return items;
        });
        this.expect('punct', ')');
        expr = {
          type: 'CallExpression',
          callee: expr,
          arguments: args,
        };
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): AstExpr {
    const t = this.peek();

    if (t.kind === 'number') {
      this.advance();
      const num = Number(t.value);
      if (!Number.isFinite(num)) {
        throw new SyntaxParseError(`Invalid numeric literal '${t.value}'`);
      }
      return { type: 'Literal', value: num };
    }

    if (t.kind === 'string') {
      this.advance();
      return { type: 'Literal', value: t.value };
    }

    if (t.kind === 'regex') {
      this.advance();
      return { type: 'Literal', value: t.value, regex: true };
    }

    if (t.kind === 'ident') {
      if (t.value === 'true') {
        this.advance();
        return { type: 'Literal', value: true };
      }
      if (t.value === 'false') {
        this.advance();
        return { type: 'Literal', value: false };
      }
      if (t.value === 'null') {
        this.advance();
        return { type: 'Literal', value: null };
      }
      if (t.value === 'this') {
        this.advance();
        return { type: 'ThisExpression' };
      }
      if (FORBIDDEN_KEYWORDS.has(t.value)) {
        throw new SyntaxParseError(
          `Disallowed keyword '${t.value}' in expression`,
          'ast_security_violation',
        );
      }
      if (RESERVED_STATEMENT_KEYWORDS.has(t.value)) {
        throw new SyntaxParseError(`Unexpected keyword '${t.value}' in expression`);
      }
      this.advance();
      return { type: 'Identifier', name: t.value };
    }

    if (this.match('punct', '(')) {
      return this.withDepth(() => {
        const expr = this.parseExpression();
        this.expect('punct', ')');
        return { type: 'ParenthesizedExpression', expression: expr };
      });
    }

    if (this.match('punct', '[')) {
      return this.withDepth(() => {
        const elements: AstExpr[] = [];
        while (!(this.peek().kind === 'punct' && this.peek().value === ']')) {
          elements.push(this.parseExpression());
          if (!this.match('punct', ',')) break;
        }
        this.expect('punct', ']');
        return { type: 'ArrayExpression', elements };
      });
    }

    if (this.match('punct', '{')) {
      return this.withDepth(() => {
        const properties: AstProperty[] = [];
        while (!(this.peek().kind === 'punct' && this.peek().value === '}')) {
          const keyTok = this.peek();
          if (keyTok.kind === 'punct' && keyTok.value === '[') {
            this.advance();
            const computedKey = this.parseExpression();
            this.expect('punct', ']');
            this.expect('punct', ':');
            const value = this.parseExpression();
            properties.push({
              type: 'Property',
              keyName: computedKey.type === 'Identifier' ? computedKey.name : '[computed]',
              computed: true,
              value,
            });
          } else if (keyTok.kind === 'ident' || keyTok.kind === 'string') {
            this.advance();
            this.expect('punct', ':');
            const value = this.parseExpression();
            properties.push({
              type: 'Property',
              keyName: keyTok.value,
              computed: false,
              value,
            });
          } else {
            throw new SyntaxParseError(`Invalid object property key '${keyTok.value}'`);
          }
          if (!this.match('punct', ',')) break;
        }
        this.expect('punct', '}');
        return { type: 'ObjectExpression', properties };
      });
    }

    throw new SyntaxParseError(`Unexpected token '${t.value || 'EOF'}'`);
  }
}

export function parseProgramFromCode(code: string): AstProgram {
  const tokens = tokenize(code);
  return new RuleParser(tokens).parseProgram();
}
