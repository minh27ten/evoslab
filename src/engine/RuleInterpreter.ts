import {
  type AstExpr,
  type AstFunctionDeclaration,
  type AstProgram,
  type AstStmt,
  parseProgramFromCode,
} from './RuleParser.ts';
import {
  ALLOWED_MATH_METHODS,
  DEFAULT_MAX_OPS_PER_CALL,
  FORBIDDEN_IDENTIFIERS,
  MAX_SANDBOX_ARRAY_LEN,
} from './RuleTokenizer.ts';
import { isValidMathArity, parseAndValidateProgram } from './RuleValidator.ts';
import type { EcologyRuleContext, EcologyRuleHook, EcologyRuleOutput } from './types.ts';

interface ExecState {
  ops: number;
  maxOps: number;
  ctx: Readonly<EcologyRuleContext>;
  ctxParamName: string;
  locals: Record<string, unknown>;
  constLocals: Set<string>;
  blockConstDecls: Set<string>;
  blockLetDecls: Set<string>;
  blockVarDecls: Set<string>;
  enclosingLetDecls: Set<string>;
  blockShadows: Array<Map<string, { hadOwn: boolean; prevVal: unknown }>>;
  hasReturned: boolean;
  returnValue: unknown;
}

function tickOp(state: ExecState): void {
  state.ops += 1;
  if (state.ops > state.maxOps) {
    throw new Error('Rule execution timed out (operation budget exceeded)');
  }
}

function toSafeNumber(v: unknown): number {
  if (v !== null && typeof v === 'object') {
    throw new Error('Object/array coercion is not permitted in numeric expressions');
  }
  return Number(v);
}

function readCtxProperty(ctx: Readonly<EcologyRuleContext>, prop: string): unknown {
  switch (prop) {
    case 'tick':
      return ctx.tick;
    case 'population':
      return ctx.population;
    case 'meanNutrients':
      return ctx.meanNutrients;
    case 'meanPheromones':
      return ctx.meanPheromones;
    case 'meanHazard':
      return ctx.meanHazard;
    case 'herbivoreRatio':
      return ctx.herbivoreRatio;
    case 'carnivoreRatio':
      return ctx.carnivoreRatio;
    case 'objectInteractions':
      return ctx.objectInteractions;
    default:
      return undefined;
  }
}

function readMathProperty(prop: string): unknown {
  switch (prop) {
    case 'PI':
      return Math.PI;
    case 'E':
      return Math.E;
    default:
      return undefined;
  }
}

function callSafeMath(method: string, args: number[]): number {
  const arityErr = isValidMathArity(method, args.length);
  if (arityErr) {
    throw new Error(arityErr);
  }
  switch (method) {
    case 'sin':
      return Math.sin(args[0]);
    case 'cos':
      return Math.cos(args[0]);
    case 'tan':
      return Math.tan(args[0]);
    case 'tanh':
      return Math.tanh(args[0]);
    case 'abs':
      return Math.abs(args[0]);
    case 'min':
      return Math.min(...args);
    case 'max':
      return Math.max(...args);
    case 'sqrt':
      return Math.sqrt(args[0]);
    case 'pow':
      return Math.pow(args[0], args[1]);
    case 'exp':
      return Math.exp(args[0]);
    case 'log':
      return Math.log(args[0]);
    case 'floor':
      return Math.floor(args[0]);
    case 'ceil':
      return Math.ceil(args[0]);
    case 'round':
      return Math.round(args[0]);
    case 'sign':
      return Math.sign(args[0]);
    default:
      throw new Error(`Unsupported Math method: ${method}`);
  }
}

function evalExpr(expr: AstExpr, state: ExecState): unknown {
  tickOp(state);

  switch (expr.type) {
    case 'Literal':
      return expr.value;
    case 'Identifier': {
      if (expr.name === state.ctxParamName) {
        return state.ctx;
      }
      if (Object.prototype.hasOwnProperty.call(state.locals, expr.name)) {
        return state.locals[expr.name];
      }
      return undefined;
    }
    case 'ParenthesizedExpression':
      return evalExpr(expr.expression, state);
    case 'ArrayExpression': {
      if (expr.elements.length > MAX_SANDBOX_ARRAY_LEN) {
        throw new Error(`Sandbox array literal exceeds maximum length (${MAX_SANDBOX_ARRAY_LEN})`);
      }
      const arr: unknown[] = [];
      for (let i = 0; i < expr.elements.length; i++) {
        const el = evalExpr(expr.elements[i], state);
        if (el !== null && typeof el === 'object') {
          throw new Error('Nested array/object elements are not permitted in sandbox arrays');
        }
        arr.push(el);
      }
      return arr;
    }
    case 'ObjectExpression': {
      const obj = Object.create(null) as Record<string, unknown>;
      for (const prop of expr.properties) {
        if (!prop.computed && !FORBIDDEN_IDENTIFIERS.has(prop.keyName)) {
          obj[prop.keyName] = evalExpr(prop.value, state);
        }
      }
      return obj;
    }
    case 'MemberExpression': {
      if (expr.computed || expr.object.type !== 'Identifier' || expr.property.type !== 'Identifier') {
        throw new Error('Disallowed property access in rule execution');
      }
      const objName = expr.object.name;
      const propName = expr.property.name;
      if (objName === state.ctxParamName) {
        return readCtxProperty(state.ctx, propName);
      }
      if (objName === 'Math') {
        return readMathProperty(propName);
      }
      throw new Error(`Disallowed member access on '${objName}'`);
    }
    case 'CallExpression': {
      const callee = expr.callee;
      if (
        callee.type !== 'MemberExpression' ||
        callee.computed ||
        callee.object.type !== 'Identifier' ||
        callee.object.name !== 'Math' ||
        callee.property.type !== 'Identifier' ||
        !ALLOWED_MATH_METHODS.has(callee.property.name)
      ) {
        throw new Error('Only pure Math.* calls are allowed');
      }
      const args = expr.arguments.map((arg) => toSafeNumber(evalExpr(arg, state)));
      return callSafeMath(callee.property.name, args);
    }
    case 'UnaryExpression': {
      const v = evalExpr(expr.argument, state);
      if (expr.operator === '-') return -toSafeNumber(v);
      if (expr.operator === '+') return +toSafeNumber(v);
      return !v;
    }
    case 'BinaryExpression': {
      const l = evalExpr(expr.left, state);
      const r = evalExpr(expr.right, state);
      switch (expr.operator) {
        case '+':
          if (typeof l === 'string' || typeof r === 'string') {
            throw new Error('String concatenation is not permitted in sandbox rules');
          }
          return toSafeNumber(l) + toSafeNumber(r);
        case '-':
          return toSafeNumber(l) - toSafeNumber(r);
        case '*':
          return toSafeNumber(l) * toSafeNumber(r);
        case '/':
          return toSafeNumber(l) / toSafeNumber(r);
        case '%':
          return toSafeNumber(l) % toSafeNumber(r);
        case '<':
          return toSafeNumber(l) < toSafeNumber(r);
        case '<=':
          return toSafeNumber(l) <= toSafeNumber(r);
        case '>':
          return toSafeNumber(l) > toSafeNumber(r);
        case '>=':
          return toSafeNumber(l) >= toSafeNumber(r);
        case '===':
          return l === r;
        case '!==':
          return l !== r;
        case '==':
          if ((l !== null && typeof l === 'object') || (r !== null && typeof r === 'object')) {
            return l === r;
          }
          return l == r;
        case '!=':
          if ((l !== null && typeof l === 'object') || (r !== null && typeof r === 'object')) {
            return l !== r;
          }
          return l != r;
        default:
          throw new Error(`Unsupported binary operator: ${expr.operator}`);
      }
    }
    case 'LogicalExpression': {
      const left = evalExpr(expr.left, state);
      if (expr.operator === '&&') {
        return left ? evalExpr(expr.right, state) : left;
      }
      return left ? left : evalExpr(expr.right, state);
    }
    case 'ConditionalExpression': {
      return evalExpr(expr.test, state)
        ? evalExpr(expr.consequent, state)
        : evalExpr(expr.alternate, state);
    }
    case 'AssignmentExpression': {
      if (expr.left.type !== 'Identifier') {
        throw new Error('Only local variable assignments are allowed');
      }
      const target = expr.left.name;
      if (
        target === 'Math' ||
        target === 'ctx' ||
        target === state.ctxParamName ||
        FORBIDDEN_IDENTIFIERS.has(target)
      ) {
        throw new Error(`Cannot assign to '${target}'`);
      }
      if (state.constLocals.has(target)) {
        throw new Error(`Cannot reassign const variable '${target}'`);
      }
      const nextVal = evalExpr(expr.right, state);
      state.locals[target] = nextVal;
      return nextVal;
    }
    default:
      throw new Error(`Disallowed expression node: ${expr.type}`);
  }
}

function execStmt(stmt: AstStmt, state: ExecState): boolean {
  tickOp(state);

  switch (stmt.type) {
    case 'EmptyStatement':
    case 'FunctionDeclaration':
      return false;
    case 'BlockStatement': {
      const savedConstLocals = new Set(state.constLocals);
      const savedBlockConstDecls = state.blockConstDecls;
      const savedBlockLetDecls = state.blockLetDecls;
      const savedBlockVarDecls = state.blockVarDecls;
      const savedEnclosingLetDecls = state.enclosingLetDecls;
      const nextEnclosingLets = new Set(savedEnclosingLetDecls);
      for (const ln of savedBlockLetDecls) nextEnclosingLets.add(ln);
      const shadows = new Map<string, { hadOwn: boolean; prevVal: unknown }>();
      state.blockConstDecls = new Set<string>();
      state.blockLetDecls = new Set<string>();
      state.blockVarDecls = new Set<string>();
      state.enclosingLetDecls = nextEnclosingLets;
      state.blockShadows.push(shadows);
      try {
        for (const inner of stmt.body) {
          if (execStmt(inner, state)) return true;
        }
        return false;
      } finally {
        state.blockShadows.pop();
        for (const [key, saved] of shadows) {
          if (saved.hadOwn) state.locals[key] = saved.prevVal;
          else delete state.locals[key];
        }
        state.constLocals = savedConstLocals;
        state.blockConstDecls = savedBlockConstDecls;
        state.blockLetDecls = savedBlockLetDecls;
        state.blockVarDecls = savedBlockVarDecls;
        state.enclosingLetDecls = savedEnclosingLetDecls;
      }
    }
    case 'VariableDeclaration': {
      for (const decl of stmt.declarations) {
        const varName = decl.id.name;
        if (
          varName === 'Math' ||
          varName === 'ctx' ||
          varName === state.ctxParamName ||
          FORBIDDEN_IDENTIFIERS.has(varName)
        ) {
          throw new Error(`Cannot shadow reserved identifier '${varName}'`);
        }
        if (stmt.kind === 'var') {
          if (state.constLocals.has(varName)) {
            throw new Error(`Cannot redeclare const variable '${varName}'`);
          }
          if (state.blockLetDecls.has(varName) || state.enclosingLetDecls.has(varName)) {
            throw new Error(`Cannot redeclare block-scoped variable '${varName}'`);
          }
        } else {
          if (state.blockConstDecls.has(varName)) {
            throw new Error(`Cannot redeclare const variable '${varName}'`);
          }
          if (state.blockLetDecls.has(varName) || state.blockVarDecls.has(varName)) {
            throw new Error(`Cannot redeclare variable '${varName}'`);
          }
        }
        const initVal = decl.init ? evalExpr(decl.init, state) : undefined;
        if (stmt.kind !== 'var' && state.blockShadows.length > 0) {
          const topShadow = state.blockShadows[state.blockShadows.length - 1];
          if (!topShadow.has(varName)) {
            topShadow.set(varName, {
              hadOwn: Object.prototype.hasOwnProperty.call(state.locals, varName),
              prevVal: state.locals[varName],
            });
          }
        }
        if (stmt.kind === 'const') {
          state.constLocals.add(varName);
          state.blockConstDecls.add(varName);
        } else if (stmt.kind === 'let') {
          state.constLocals.delete(varName);
          state.blockLetDecls.add(varName);
        } else if (stmt.kind === 'var') {
          state.blockVarDecls.add(varName);
        }
        state.locals[varName] = initVal;
      }
      return false;
    }
    case 'ExpressionStatement': {
      evalExpr(stmt.expression, state);
      return false;
    }
    case 'IfStatement': {
      if (evalExpr(stmt.test, state)) {
        return execStmt(stmt.consequent, state);
      }
      if (stmt.alternate) {
        return execStmt(stmt.alternate, state);
      }
      return false;
    }
    case 'WhileStatement': {
      while (evalExpr(stmt.test, state)) {
        if (execStmt(stmt.body, state)) return true;
      }
      return false;
    }
    case 'ReturnStatement': {
      state.returnValue = stmt.argument ? evalExpr(stmt.argument, state) : undefined;
      state.hasReturned = true;
      return true;
    }
  }
}

function readNumericRuleField(raw: Record<string, unknown>, key: string): number | undefined {
  if (!Object.prototype.hasOwnProperty.call(raw, key)) return undefined;
  const val = raw[key];
  return typeof val === 'number' ? val : undefined;
}

export function compileParsedProgram(program: AstProgram, maxOpsPerCall: number): EcologyRuleHook {
  const evaluateFn = program.body.find(
    (stmt): stmt is AstFunctionDeclaration =>
      stmt.type === 'FunctionDeclaration' && stmt.id.name === 'evaluate',
  );
  if (!evaluateFn) {
    throw new Error('Function evaluate(ctx) not found after parsing');
  }
  const ctxParamName = evaluateFn.params[0]?.name ?? 'ctx';
  const scratchLocals = Object.create(null) as Record<string, unknown>;
  const scratchState: ExecState = {
    ops: 0,
    maxOps: DEFAULT_MAX_OPS_PER_CALL,
    ctx: undefined as unknown as Readonly<EcologyRuleContext>,
    ctxParamName,
    locals: scratchLocals,
    constLocals: new Set<string>(),
    blockConstDecls: new Set<string>(),
    blockLetDecls: new Set<string>(),
    blockVarDecls: new Set<string>(),
    enclosingLetDecls: new Set<string>(),
    blockShadows: [],
    hasReturned: false,
    returnValue: undefined,
  };

  return (ctx: Readonly<EcologyRuleContext>): EcologyRuleOutput | null => {
    const safeMaxOps = Number.isFinite(maxOpsPerCall)
      ? Math.max(1, Math.floor(maxOpsPerCall))
      : DEFAULT_MAX_OPS_PER_CALL;
    scratchState.ops = 0;
    scratchState.maxOps = safeMaxOps;
    scratchState.ctx = ctx;
    scratchState.hasReturned = false;
    scratchState.returnValue = undefined;
    scratchState.constLocals.clear();
    scratchState.blockConstDecls.clear();
    scratchState.blockLetDecls.clear();
    scratchState.blockVarDecls.clear();
    scratchState.enclosingLetDecls.clear();
    scratchState.blockShadows.length = 0;
    for (const k in scratchLocals) {
      delete scratchLocals[k];
    }

    execStmt(evaluateFn.body, scratchState);
    const result = scratchState.hasReturned ? scratchState.returnValue : undefined;
    if (
      result === null ||
      result === undefined ||
      typeof result !== 'object' ||
      Array.isArray(result)
    ) {
      return null;
    }
    const raw = result as Record<string, unknown>;
    return {
      nutrientGrowthDelta: readNumericRuleField(raw, 'nutrientGrowthDelta'),
      nutrientDecayDelta: readNumericRuleField(raw, 'nutrientDecayDelta'),
      hazardPenaltyDelta: readNumericRuleField(raw, 'hazardPenaltyDelta'),
      ventIntensityDelta: readNumericRuleField(raw, 'ventIntensityDelta'),
      energyDrainMultiplier: readNumericRuleField(raw, 'energyDrainMultiplier'),
    };
  };
}

/**
 * Compiles custom ecological rule code into an isolated pure-TypeScript AST interpreter
 * with zero eval/new Function and a strict operation budget on every tick call.
 */
export function compileSandboxedRule(
  code: string,
  maxOpsPerCall = DEFAULT_MAX_OPS_PER_CALL,
  skipAstCheck = false,
): EcologyRuleHook {
  if (!skipAstCheck) {
    const { result, program } = parseAndValidateProgram(code);
    if (!result.valid || !program) {
      throw new Error(`${result.reason}: ${result.errors.join('; ')}`);
    }
    return compileParsedProgram(program, maxOpsPerCall);
  }

  const program = parseProgramFromCode(code.trim());
  return compileParsedProgram(program, maxOpsPerCall);
}
