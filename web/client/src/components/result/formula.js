const MAX_LENGTH = 500;
const MAX_DEPTH = 20;
const FUNCTIONS = new Set(['round', 'abs', 'coalesce']);

function fail(message, position) {
  throw new Error(`${message} at position ${position}`);
}

function tokenize(text) {
  const tokens = [];
  const number = /\d+(?:\.\d*)?(?:[eE][+-]?\d+)?|\.\d+(?:[eE][+-]?\d+)?/y;
  const ident = /[A-Za-z_$][A-Za-z0-9_$]*/y;
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') { i++; continue; }
    number.lastIndex = i;
    const num = number.exec(text);
    if (num) {
      const value = Number(num[0]);
      if (!Number.isFinite(value)) fail('Invalid number', i);
      tokens.push({ type: 'number', value, pos: i });
      i += num[0].length;
      continue;
    }
    ident.lastIndex = i;
    const name = ident.exec(text);
    if (name) {
      tokens.push({ type: 'ident', value: name[0], pos: i });
      i += name[0].length;
      continue;
    }
    if ('+-*/(),.'.includes(ch)) {
      tokens.push({ type: ch, pos: i });
      i++;
      continue;
    }
    fail(`Unexpected character '${ch}'`, i);
  }
  tokens.push({ type: 'eof', pos: text.length });
  return tokens;
}

function parse(text, allowed) {
  const tokens = tokenize(text);
  let index = 0;
  const peek = () => tokens[index];
  const take = () => tokens[index++];

  function expect(type) {
    const token = peek();
    if (token.type !== type) fail(`Expected '${type}'`, token.pos);
    return take();
  }

  function parseExpression(depth) { return parseAdd(depth); }

  function parseAdd(depth) {
    let left = parseMul(depth);
    while (peek().type === '+' || peek().type === '-') {
      const op = take().type;
      left = { kind: 'binary', op, left, right: parseMul(depth) };
    }
    return left;
  }

  function parseMul(depth) {
    let left = parseUnary(depth);
    while (peek().type === '*' || peek().type === '/') {
      const op = take().type;
      left = { kind: 'binary', op, left, right: parseUnary(depth) };
    }
    return left;
  }

  function parseUnary(depth) {
    const token = peek();
    if (token.type === '+' || token.type === '-') {
      if (depth + 1 > MAX_DEPTH) fail('Formula is nested too deeply', token.pos);
      take();
      return { kind: 'unary', op: token.type, arg: parseUnary(depth + 1) };
    }
    return parsePrimary(depth);
  }

  function parsePrimary(depth) {
    const token = peek();
    if (token.type === 'number') {
      take();
      return { kind: 'number', value: token.value };
    }
    if (token.type === '(') {
      if (depth + 1 > MAX_DEPTH) fail('Formula is nested too deeply', token.pos);
      take();
      const inner = parseExpression(depth + 1);
      expect(')');
      return inner;
    }
    if (token.type === 'ident') {
      const next = tokens[index + 1];
      if (next?.type === '(') {
        if (!FUNCTIONS.has(token.value)) fail(`Unknown function '${token.value}'`, token.pos);
        if (depth + 1 > MAX_DEPTH) fail('Formula is nested too deeply', token.pos);
        take();
        take();
        const args = [];
        if (peek().type !== ')') {
          for (;;) {
            args.push(parseExpression(depth + 1));
            if (peek().type !== ',') break;
            take();
          }
        }
        expect(')');
        if (token.value === 'round' && (args.length < 1 || args.length > 2)) fail('round expects 1 or 2 arguments', token.pos);
        if (token.value === 'abs' && args.length !== 1) fail('abs expects 1 argument', token.pos);
        if (token.value === 'coalesce' && args.length < 2) fail('coalesce expects at least 2 arguments', token.pos);
        return { kind: 'call', name: token.value, args };
      }
      if (next?.type === '.') {
        take();
        take();
        const member = peek();
        if (member.type !== 'ident') fail('Expected a member name', member.pos);
        take();
        const name = `${token.value}.${member.value}`;
        if (!allowed.has(name)) fail(`Unknown measure '${name}'`, token.pos);
        return { kind: 'measure', name };
      }
      fail(`Expected '.' after '${token.value}'`, token.pos);
    }
    fail('Expected a value', token.pos);
  }

  const ast = parseExpression(0);
  if (peek().type !== 'eof') fail('Unexpected input', peek().pos);
  return ast;
}

const NULL_OK = { ok: false, value: 0, tainted: false };
const nullValue = (tainted) => ({ ok: false, value: 0, tainted: Boolean(tainted) });

function measureValue(row, name) {
  if (row === null || (typeof row !== 'object' && typeof row !== 'function') || !Object.hasOwn(row, name)) return nullValue(true);
  const value = row[name];
  if (typeof value === 'number') return Number.isFinite(value) ? { ok: true, value, tainted: false } : nullValue(true);
  if (typeof value === 'string' && value.trim() !== '') {
    const number = Number(value);
    return Number.isFinite(number) ? { ok: true, value: number, tainted: false } : nullValue(true);
  }
  return nullValue(true);
}

function evaluate(node, row) {
  switch (node.kind) {
    case 'number': return { ok: true, value: node.value, tainted: false };
    case 'measure': return measureValue(row, node.name);
    case 'unary': {
      const arg = evaluate(node.arg, row);
      if (!arg.ok) return nullValue(arg.tainted);
      const value = node.op === '-' ? -arg.value : arg.value;
      return Number.isFinite(value) ? { ok: true, value, tainted: false } : NULL_OK;
    }
    case 'binary': {
      const left = evaluate(node.left, row);
      const right = evaluate(node.right, row);
      if (!left.ok || !right.ok) return nullValue(left.tainted || right.tainted);
      if (node.op === '/' && right.value === 0) return NULL_OK;
      const value = node.op === '+' ? left.value + right.value
        : node.op === '-' ? left.value - right.value
        : node.op === '*' ? left.value * right.value
        : left.value / right.value;
      return Number.isFinite(value) ? { ok: true, value, tainted: false } : NULL_OK;
    }
    case 'call': {
      const values = node.args.map((arg) => evaluate(arg, row));
      if (node.name === 'coalesce') {
        // Even a fallback argument can be masked. Only arithmetic errors may be replaced.
        if (values.some(value => value.tainted)) return nullValue(true);
        return values.find(value => value.ok) ?? NULL_OK;
      }
      if (values.some((value) => !value.ok)) return nullValue(values.some((value) => value.tainted));
      if (node.name === 'abs') {
        const value = Math.abs(values[0].value);
        return Number.isFinite(value) ? { ok: true, value, tainted: false } : NULL_OK;
      }
      const digits = node.args.length === 2 ? values[1].value : 0;
      if (!Number.isInteger(digits)) return NULL_OK;
      // Shift decimal digits before rounding to avoid binary scaling errors such as 1.005 * 100.
      const original = values[0].value;
      if (original === 0 || digits > 324) return values[0];
      if (digits < -308) return { ok: true, value: 0, tainted: false };
      const [body, exponent = '0'] = Math.abs(original).toString().split('e');
      const scaled = Number(body + 'e' + (Number(exponent) + digits));
      if (scaled >= Number.MAX_SAFE_INTEGER) return values[0];
      const value = Math.sign(original) * Number(Math.round(scaled) + 'e' + (-digits));
      return Number.isFinite(value) ? { ok: true, value, tainted: false } : NULL_OK;
    }
    default: return NULL_OK;
  }
}

export function compileFormula(text, measures) {
  if (typeof text !== 'string') fail('Formula must be text', 0);
  if (text.length > MAX_LENGTH) fail('Formula is too long', MAX_LENGTH);
  if (measures !== undefined && !Array.isArray(measures)) fail('Measures must be an array', 0);
  const allowed = new Set((measures ?? []).filter((name) => typeof name === 'string'));
  const ast = parse(text, allowed);
  return (row) => {
    const result = evaluate(ast, row);
    return result.ok ? result.value : null;
  };
}
