import {
  type AstArrayExpression,
  type AstAssignmentExpression,
  type AstBlockStatement,
  type AstCallExpression,
  type AstFunctionDeclaration,
  type AstIdentifier,
  type AstIfStatement,
  type AstLiteral,
  type AstMemberExpression,
  type AstProgram,
  type AstProperty,
  type AstVariableDeclaration,
  parseProgramFromCode,
} from './RuleParser.ts';
import {
  ALLOWED_CTX_PROPERTIES,
  ALLOWED_MATH_METHODS,
  ALLOWED_MATH_PROPERTIES,
  ALLOWED_NODE_TYPES,
  FORBIDDEN_IDENTIFIERS,
  MAX_PARSE_DEPTH,
  MAX_RULE_CODE_LENGTH,
  MAX_SANDBOX_ARRAY_LEN,
  SyntaxParseError,
} from './RuleTokenizer.ts';

export interface AstValidationResult {
  valid: boolean;
  reason?: 'syntax_error' | 'ast_security_violation';
  errors: string[];
}

export function isValidMathArity(method: string, argCount: number): string | null {
  if (method === 'pow') {
    return argCount === 2 ? null : 'Math.pow requires exactly 2 arguments';
  }
  if (method === 'min' || method === 'max') {
    return argCount >= 1 && argCount <= 8 ? null : `Math.${method} requires 1 to 8 arguments`;
  }
  return argCount === 1 ? null : `Math.${method} requires exactly 1 argument`;
}

function walkAst(
  node: unknown,
  errors: string[],
  ctxParamName: string,
  constNames: Set<string>,
  depth = 0,
  blockConstNames: Set<string> = constNames,
  blockLetNames: Set<string> = new Set<string>(),
  enclosingLetNames: Set<string> = new Set<string>(),
  blockVarNames: Set<string> = new Set<string>(),
): void {
  if (!node || typeof node !== 'object') return;
  if (depth > MAX_PARSE_DEPTH + 16) {
    errors.push(`AST depth exceeds maximum allowed limit (${MAX_PARSE_DEPTH})`);
    return;
  }

  const typed = node as { type?: string };
  const nodeType = typed.type;
  if (!nodeType) return;

  if (!ALLOWED_NODE_TYPES.has(nodeType)) {
    errors.push(`Disallowed AST syntax: ${nodeType}`);
    return;
  }

  if (nodeType === 'FunctionDeclaration') {
    errors.push('Nested function declarations are not allowed inside evaluate()');
    return;
  }

  if (nodeType === 'Literal') {
    const lit = node as AstLiteral;
    if (lit.regex) {
      errors.push('RegExp literals are not permitted');
      return;
    }
    return;
  }

  if (nodeType === 'Identifier') {
    const id = node as AstIdentifier;
    if (FORBIDDEN_IDENTIFIERS.has(id.name)) {
      errors.push(`Forbidden security identifier: ${id.name}`);
      return;
    }
    return;
  }

  if (nodeType === 'Property') {
    const prop = node as AstProperty;
    if (prop.computed || FORBIDDEN_IDENTIFIERS.has(prop.keyName)) {
      errors.push(`Forbidden object property key: ${prop.keyName}`);
      return;
    }
    walkAst(
      prop.value,
      errors,
      ctxParamName,
      constNames,
      depth + 1,
      blockConstNames,
      blockLetNames,
      enclosingLetNames,
      blockVarNames,
    );
    return;
  }

  if (nodeType === 'ArrayExpression') {
    const arrExpr = node as AstArrayExpression;
    if (arrExpr.elements.length > MAX_SANDBOX_ARRAY_LEN) {
      errors.push(`Sandbox array literal exceeds maximum length (${MAX_SANDBOX_ARRAY_LEN})`);
      return;
    }
    for (let i = 0; i < arrExpr.elements.length; i++) {
      const el = arrExpr.elements[i] as { type?: string; expression?: unknown };
      let unwrapped = el;
      while (unwrapped && unwrapped.type === 'ParenthesizedExpression') {
        unwrapped = unwrapped.expression as { type?: string; expression?: unknown };
      }
      if (unwrapped?.type === 'ArrayExpression' || unwrapped?.type === 'ObjectExpression') {
        errors.push('Nested array/object elements are not permitted in sandbox arrays');
        return;
      }
      walkAst(
        arrExpr.elements[i],
        errors,
        ctxParamName,
        constNames,
        depth + 1,
        blockConstNames,
        blockLetNames,
        enclosingLetNames,
        blockVarNames,
      );
    }
    return;
  }

  if (nodeType === 'VariableDeclaration') {
    const declStmt = node as AstVariableDeclaration;
    for (let i = 0; i < declStmt.declarations.length; i++) {
      const decl = declStmt.declarations[i];
      const varName = decl.id.name;
      if (
        varName === 'Math' ||
        varName === 'ctx' ||
        varName === ctxParamName ||
        FORBIDDEN_IDENTIFIERS.has(varName)
      ) {
        errors.push(`Cannot shadow reserved identifier '${varName}'`);
        return;
      }
      if (declStmt.kind === 'var') {
        if (constNames.has(varName)) {
          errors.push(`Cannot redeclare constant '${varName}'`);
          return;
        }
        if (blockLetNames.has(varName) || enclosingLetNames.has(varName)) {
          errors.push(`Cannot redeclare block-scoped variable '${varName}'`);
          return;
        }
      } else {
        if (blockConstNames.has(varName)) {
          errors.push(`Cannot redeclare constant '${varName}'`);
          return;
        }
        if (blockLetNames.has(varName) || blockVarNames.has(varName)) {
          errors.push(`Cannot redeclare variable '${varName}'`);
          return;
        }
      }
      if (declStmt.kind === 'const' && !decl.init) {
        errors.push(`const declaration '${varName}' requires an initializer`);
        return;
      }
      // Walk initializer BEFORE adding/clearing lexical bindings so `{ let x = (x = 99); }` sees outer const `x`.
      if (decl.init) {
        walkAst(
          decl.init,
          errors,
          ctxParamName,
          constNames,
          depth + 1,
          blockConstNames,
          blockLetNames,
          enclosingLetNames,
          blockVarNames,
        );
      }
      if (declStmt.kind === 'const') {
        constNames.add(varName);
        blockConstNames.add(varName);
      } else if (declStmt.kind === 'let') {
        constNames.delete(varName);
        blockLetNames.add(varName);
      } else if (declStmt.kind === 'var') {
        blockVarNames.add(varName);
      }
    }
    return;
  }

  if (nodeType === 'MemberExpression') {
    const mem = node as AstMemberExpression;
    if (mem.computed) {
      errors.push('Computed bracket member access [...] is not allowed');
      return;
    }
    if (mem.object.type !== 'Identifier' || mem.property.type !== 'Identifier') {
      errors.push(`Only direct property access on Math.<fn> or ${ctxParamName}.<field> is allowed`);
      return;
    }
    const objName = mem.object.name;
    const propName = mem.property.name;
    if (objName === 'Math') {
      if (!ALLOWED_MATH_PROPERTIES.has(propName)) {
        errors.push(`Property Math.${propName} is not in the math whitelist`);
        return;
      }
    } else if (objName === ctxParamName) {
      if (!ALLOWED_CTX_PROPERTIES.has(propName)) {
        errors.push(`Invalid ${ctxParamName}.${propName} property`);
        return;
      }
    } else {
      errors.push(`Member access on '${objName}' is not allowed`);
      return;
    }
    return;
  }

  if (nodeType === 'CallExpression') {
    const call = node as AstCallExpression;
    const callee = call.callee;
    if (
      callee.type !== 'MemberExpression' ||
      callee.computed ||
      callee.object.type !== 'Identifier' ||
      callee.object.name !== 'Math' ||
      callee.property.type !== 'Identifier' ||
      !ALLOWED_MATH_METHODS.has(callee.property.name)
    ) {
      errors.push('Only pure Math.* math function calls are allowed');
      return;
    }
    const arityErr = isValidMathArity(callee.property.name, call.arguments.length);
    if (arityErr) {
      errors.push(arityErr);
      return;
    }
    for (const arg of call.arguments) {
      walkAst(
        arg,
        errors,
        ctxParamName,
        constNames,
        depth + 1,
        blockConstNames,
        blockLetNames,
        enclosingLetNames,
        blockVarNames,
      );
    }
    return;
  }

  if (nodeType === 'AssignmentExpression') {
    const assign = node as AstAssignmentExpression;
    if (assign.left.type !== 'Identifier') {
      errors.push('Only local variable assignments are allowed');
      return;
    }
    const targetName = assign.left.name;
    if (
      targetName === 'Math' ||
      targetName === 'ctx' ||
      targetName === ctxParamName ||
      FORBIDDEN_IDENTIFIERS.has(targetName)
    ) {
      errors.push(`Cannot overwrite '${targetName}'`);
      return;
    }
    if (constNames.has(targetName)) {
      errors.push(`Cannot reassign const variable '${targetName}'`);
      return;
    }
    walkAst(
      assign.right,
      errors,
      ctxParamName,
      constNames,
      depth + 1,
      blockConstNames,
      blockLetNames,
      enclosingLetNames,
      blockVarNames,
    );
    return;
  }

  if (nodeType === 'IfStatement') {
    const ifStmt = node as AstIfStatement;
    walkAst(
      ifStmt.test,
      errors,
      ctxParamName,
      constNames,
      depth + 1,
      blockConstNames,
      blockLetNames,
      enclosingLetNames,
      blockVarNames,
    );
    walkAst(
      ifStmt.consequent,
      errors,
      ctxParamName,
      new Set(constNames),
      depth + 1,
      new Set(blockConstNames),
      new Set(blockLetNames),
      new Set(enclosingLetNames),
      blockVarNames,
    );
    if (ifStmt.alternate) {
      walkAst(
        ifStmt.alternate,
        errors,
        ctxParamName,
        new Set(constNames),
        depth + 1,
        new Set(blockConstNames),
        new Set(blockLetNames),
        new Set(enclosingLetNames),
        blockVarNames,
      );
    }
    return;
  }

  if (nodeType === 'BlockStatement') {
    const block = node as AstBlockStatement;
    const blockConsts = new Set(constNames);
    const blockOwnConsts = new Set<string>();
    const blockOwnLets = new Set<string>();
    const blockOwnVars = new Set<string>();
    const innerEnclosingLets = new Set(enclosingLetNames);
    for (const ln of blockLetNames) innerEnclosingLets.add(ln);
    for (let i = 0; i < block.body.length; i++) {
      walkAst(
        block.body[i],
        errors,
        ctxParamName,
        blockConsts,
        depth + 1,
        blockOwnConsts,
        blockOwnLets,
        innerEnclosingLets,
        blockOwnVars,
      );
    }
    return;
  }

  for (const [key, val] of Object.entries(node as Record<string, unknown>)) {
    if (key === 'type') continue;
    if (Array.isArray(val)) {
      for (let i = 0; i < val.length; i++) {
        walkAst(
          val[i],
          errors,
          ctxParamName,
          constNames,
          depth + 1,
          blockConstNames,
          blockLetNames,
          enclosingLetNames,
          blockVarNames,
        );
      }
    } else if (val && typeof val === 'object') {
      walkAst(
        val,
        errors,
        ctxParamName,
        constNames,
        depth + 1,
        blockConstNames,
        blockLetNames,
        enclosingLetNames,
        blockVarNames,
      );
    }
  }
}

export function validateParsedProgram(program: AstProgram): AstValidationResult {
  const errors: string[] = [];
  const evalFns: AstFunctionDeclaration[] = [];

  for (let i = 0; i < program.body.length; i++) {
    const stmt = program.body[i];
    if (stmt.type === 'EmptyStatement') continue;
    if (stmt.type === 'FunctionDeclaration') {
      if (stmt.id.name !== 'evaluate') {
        errors.push(`Disallowed top-level function '${stmt.id.name}' (only evaluate is allowed)`);
      } else {
        evalFns.push(stmt);
      }
      continue;
    }
    errors.push(`Disallowed top-level statement '${stmt.type}' outside function evaluate`);
  }

  if (errors.length > 0) {
    return { valid: false, reason: 'ast_security_violation', errors };
  }

  if (evalFns.length === 0) {
    return {
      valid: false,
      reason: 'syntax_error',
      errors: ['Missing top-level `function evaluate(ctx) { ... }` declaration'],
    };
  }

  if (evalFns.length > 1) {
    return {
      valid: false,
      reason: 'ast_security_violation',
      errors: ['Multiple evaluate() declarations are not allowed'],
    };
  }

  const evaluateFn = evalFns[0];
  if (evaluateFn.params.length > 1) {
    return {
      valid: false,
      reason: 'ast_security_violation',
      errors: ['evaluate() accepts at most 1 context parameter'],
    };
  }

  for (let i = 0; i < evaluateFn.params.length; i++) {
    const pName = evaluateFn.params[i].name;
    if (pName === 'Math' || FORBIDDEN_IDENTIFIERS.has(pName)) {
      return {
        valid: false,
        reason: 'ast_security_violation',
        errors: [`Forbidden parameter identifier '${pName}'`],
      };
    }
  }

  const ctxParamName = evaluateFn.params[0]?.name ?? 'ctx';
  const constNames = new Set<string>();
  walkAst(evaluateFn.body, errors, ctxParamName, constNames, 0);

  if (errors.length > 0) {
    return { valid: false, reason: 'ast_security_violation', errors };
  }

  return { valid: true, errors: [] };
}

export function parseAndValidateProgram(code: string): {
  result: AstValidationResult;
  program?: AstProgram;
} {
  const trimmed = code.trim();
  if (!trimmed) {
    return { result: { valid: false, reason: 'syntax_error', errors: ['Rule code is empty'] } };
  }
  if (trimmed.length > MAX_RULE_CODE_LENGTH) {
    return {
      result: {
        valid: false,
        reason: 'ast_security_violation',
        errors: [`Rule code exceeds ${MAX_RULE_CODE_LENGTH} character limit`],
      },
    };
  }

  let program: AstProgram;
  try {
    program = parseProgramFromCode(trimmed);
  } catch (err) {
    if (err instanceof SyntaxParseError && err.securityReason === 'ast_security_violation') {
      return {
        result: {
          valid: false,
          reason: 'ast_security_violation',
          errors: [err.message],
        },
      };
    }
    return {
      result: {
        valid: false,
        reason: 'syntax_error',
        errors: [err instanceof Error ? err.message : String(err)],
      },
    };
  }

  return {
    result: validateParsedProgram(program),
    program,
  };
}

/**
 * Parses candidate custom rule code in pure TypeScript and enforces a strict AST
 * security & syntax whitelist without eval, new Function, or Node VM dependencies.
 */
export function validateCustomRuleAST(code: string): AstValidationResult {
  return parseAndValidateProgram(code).result;
}
