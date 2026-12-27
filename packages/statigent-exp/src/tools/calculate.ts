import { defineTool } from "@earendil-works/pi-coding-agent";
import { Decimal } from "decimal.js";
import { Type } from "typebox";

// 局部配置不改变 SDK 或其他包的 Decimal 行为。限制数值范围，防止构造极大中间量。
const Num = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_UP });
type Value = Decimal | Decimal[] | string | boolean;

function scalar(value: Value | undefined): Decimal {
  if (!(value instanceof Num)) throw new Error("Expected a number");
  return value;
}

function vector(value: Value): Decimal[] {
  if (!Array.isArray(value) || !value.length)
    throw new Error("Expected a nonempty numeric vector");
  return value;
}

function date(value: Value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value))
    throw new Error('Expected "YYYY-MM-DD"');
  const d = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== value)
    throw new Error("Invalid calendar date");
  return d;
}

const precedence = new Map(
  Object.entries({
    "==": 1,
    "!=": 1,
    "<": 1,
    ">": 1,
    "<=": 1,
    ">=": 1,
    "+": 2,
    "-": 2,
    "*": 3,
    "/": 3,
    "%": 3,
    "^": 5,
    "**": 5,
  }),
);

function binary(op: string, a: Decimal, b: Decimal) {
  switch (op) {
    case "+":
      return a.plus(b);
    case "-":
      return a.minus(b);
    case "*":
      return a.times(b);
    case "/":
      return a.div(b);
    case "%":
      return a.mod(b);
    case "^":
    case "**":
      return a.pow(b);
    case ">":
      return a.gt(b);
    case "<":
      return a.lt(b);
    case ">=":
      return a.gte(b);
    case "<=":
      return a.lte(b);
    case "==":
      return a.eq(b);
    case "!=":
      return !a.eq(b);
    default:
      throw new Error("Unsupported operator");
  }
}

function apply(name: string, args: Value[]): Value {
  const [x, y, z] = args;
  const arity = (min: number, max = min) => {
    if (args.length < min || args.length > max)
      throw new Error("Invalid argument count for " + name);
  };
  switch (name) {
    case "days_between":
      arity(2);
      return new Num((date(y).getTime() - date(x).getTime()) / 86400000);
    case "weekday":
      arity(1);
      return new Num(date(x).getUTCDay() || 7);
    case "add_days": {
      arity(2);
      const d = date(x),
        days = scalar(y);
      if (!days.isInteger() || days.abs().gt(3650000))
        throw new Error("Expected a whole number of days in range");
      d.setUTCDate(d.getUTCDate() + days.toNumber());
      if (d.getUTCFullYear() < 1 || d.getUTCFullYear() > 9999)
        throw new Error("Date outside supported range");
      return d.toISOString().slice(0, 10);
    }
    case "days_in_month":
    case "days_in_year": {
      arity(name === "days_in_year" ? 1 : 2);
      const year = scalar(x).toNumber(),
        month = name === "days_in_month" ? scalar(y).toNumber() : 2;
      if (
        !Number.isInteger(year) ||
        year < 1 ||
        year > 9999 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      )
        throw new Error("Invalid year or month");
      const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
      return new Num(
        name === "days_in_year"
          ? leap
            ? 366
            : 365
          : [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][
              month - 1
            ],
      );
    }
    case "nearest": {
      arity(2, 3);
      const target = scalar(x),
        values = vector(y);
      const distances = values.map((v) => v.minus(target).abs());
      const best = Num.min(...distances);
      // 保留并列值，业务上的破局规则由分析师判断。
      if (z === undefined)
        return values.filter((_, i) => distances[i].eq(best));
      if (
        typeof z !== "string" ||
        !/^[A-Za-z0-9]+$/.test(z) ||
        new Set(z).size !== values.length ||
        z.length !== values.length
      )
        throw new Error("Supply one distinct letter or digit per candidate");
      return values
        .flatMap((v, i) =>
          distances[i].eq(best) ? [z[i] + ". " + v.toString()] : [],
        )
        .join(" | ");
    }
    case "round": {
      arity(1, 3);
      const dp = y === undefined ? 0 : scalar(y).toNumber();
      if (!Number.isInteger(dp) || dp < 0 || dp > 40)
        throw new Error("Decimal places must be 0..40");
      if (z !== undefined && z !== "half_up" && z !== "half_even")
        throw new Error("Unknown rounding mode");
      return scalar(x).toDecimalPlaces(
        dp,
        z === "half_even" ? Num.ROUND_HALF_EVEN : Num.ROUND_HALF_UP,
      );
    }
    case "abs":
    case "sqrt":
    case "log":
    case "log10":
    case "exp":
    case "floor":
    case "ceil": {
      arity(1);
      const fn = (v: Decimal) => {
        switch (name) {
          case "abs":
            return v.abs();
          case "sqrt":
            return v.sqrt();
          case "log":
            return v.ln();
          case "log10":
            return v.log(10);
          case "exp":
            return v.exp();
          case "floor":
            return v.floor();
          default:
            return v.ceil();
        }
      };
      return Array.isArray(x) ? x.map(fn) : fn(scalar(x));
    }
    case "sum":
    case "mean":
    case "median":
    case "min":
    case "max":
    case "count":
    case "argmin":
    case "argmax":
    case "std":
    case "var": {
      if (["min", "max", "sum", "mean"].includes(name) && !Array.isArray(x)) {
        if (args.length > 128) throw new Error("Too many numbers");
        return apply(name, [args.map(scalar)]);
      }
      arity(1, name === "std" || name === "var" ? 2 : 1);
      const v = vector(x),
        n = v.length;
      if (name === "count") return new Num(n);
      if (name === "median") {
        const sorted = [...v].sort((a, b) => a.cmp(b));
        return sorted[Math.floor(n / 2)]
          .plus(sorted[Math.floor((n - 1) / 2)])
          .div(2);
      }
      if (["min", "max", "argmin", "argmax"].includes(name)) {
        const best = name.endsWith("min") ? Num.min(...v) : Num.max(...v);
        return name.startsWith("arg")
          ? new Num(v.findIndex((t) => t.eq(best)))
          : best;
      }
      const sum = Num.sum(...v);
      if (name === "sum") return sum;
      const mean = sum.div(n);
      if (name === "mean") return mean;
      const ddof = y === undefined ? 0 : scalar(y).toNumber();
      if (!Number.isInteger(ddof) || ddof < 0 || ddof >= n)
        throw new Error("Require 0 <= ddof < count");
      const variance = Num.sum(...v.map((t) => t.minus(mean).pow(2))).div(
        n - ddof,
      );
      return name === "std" ? variance.sqrt() : variance;
    }
    default:
      throw new Error("Unknown function: " + name);
  }
}

// 只解析白名单表达式。没有对象访问、循环、代码执行或跨调用状态。
export function calculate(source: string): string {
  if (source.length > 4096) throw new Error("Use at most 4096 characters");
  const variables = new Map<string, Value>([
    ["pi", Num.acos(-1)],
    ["e", Num.exp(1)],
  ]);
  const tokens =
    source.match(
      /\r?\n|[A-Za-z_]\w*|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|"[^"\r\n]*"|'[^'\r\n]*'|\*\*|[<>=!]=|\S/g,
    ) ?? [];
  let pos = 0,
    work = 0;
  function take(token: string) {
    if (tokens[pos] !== token) return false;
    pos++;
    return true;
  }
  function expect(token: string) {
    if (!take(token))
      throw new Error("Expected " + token + " near " + (tokens[pos] ?? "end"));
  }
  function checked(value: Value): Value {
    const values = Array.isArray(value) ? value : [value];
    work += values.length;
    if (work > 8192 || values.length > 128)
      throw new Error("Use smaller calculations (up to 128 elements)");
    for (const v of values)
      if (v instanceof Num && (!v.isFinite() || Math.abs(v.e) > 1000))
        throw new Error("Outside real domain or numeric range");
    return value;
  }
  function list(end: string, depth: number) {
    const args: Value[] = [];
    if (!take(end)) {
      do {
        args.push(expr(0, depth + 1));
      } while (take(","));
      expect(end);
    }
    return args;
  }
  function atom(depth: number): Value {
    if (take("(")) {
      const x = expr(0, depth + 1);
      expect(")");
      return x;
    }
    if (take("[")) return vector(list("]", depth).map(scalar));
    if (take("-")) return scalar(expr(4, depth + 1)).neg();
    if (take("+")) return scalar(expr(4, depth + 1));
    const s = tokens[pos++];
    if (!s) throw new Error("Expected expression");
    if (/^['"]/.test(s)) return s.slice(1, -1);
    if (/^[.0-9]/.test(s)) return new Num(s);
    if (take("(")) return apply(s, list(")", depth));
    const v = variables.get(s);
    if (v === undefined) throw new Error("Unknown name: " + s);
    return v;
  }
  function expr(min: number, depth: number): Value {
    if (depth > 48) throw new Error("Expression too deeply nested");
    let left = checked(atom(depth));
    while (true) {
      const op = tokens[pos],
        priority = precedence.get(op);
      if (priority === undefined || priority < min) return left;
      pos++;
      const right = expr(priority === 5 ? priority : priority + 1, depth + 1);
      const a = left,
        b = right;
      if (Array.isArray(a) || Array.isArray(b)) {
        const n = Array.isArray(a) ? a.length : vector(b).length;
        if (Array.isArray(b) && b.length !== n)
          throw new Error("Vector lengths differ");
        left = checked(
          Array.from({ length: n }, (_, i) =>
            scalar(
              binary(
                op,
                Array.isArray(a) ? a[i] : scalar(a),
                Array.isArray(b) ? b[i] : scalar(b),
              ),
            ),
          ),
        );
      } else left = checked(binary(op, scalar(a), scalar(b)));
    }
  }
  function separator() {
    return take(";") || take("\n") || take("\r\n");
  }
  let result: Value | undefined;
  while (pos < tokens.length) {
    if (separator()) continue;
    const name = tokens[pos];
    if (/^[A-Za-z_]/.test(name) && tokens[pos + 1] === "=") {
      pos += 2;
      result = expr(0, 0);
      variables.set(name, result);
    } else result = expr(0, 0);
    if (pos < tokens.length && !separator())
      throw new Error("Unexpected token " + tokens[pos]);
  }
  if (result === undefined) throw new Error("Expected expression");
  return Array.isArray(result) ? "[" + result.join(", ") + "]" : String(result);
}

export function createCalculateTool() {
  return defineTool({
    name: "calculate",
    label: "Calculate",
    description:
      "Use nearest(value, [candidates], 'ABC') to match numeric choices by distance (one label per candidate). Omit labels to return just the nearest values. For rounding use round(value, places). One short numerical check per decision. Stateless, no files or code. Use decimals (40 significant digits), + - * / % ^, scalar comparisons, local assignments separated by newlines or semicolons. Returns the last expression. Group results in [x,y]. No loops, comments or string concatenation. Arithmetic broadcasts over numeric vectors (up to 128 items). Functions: abs, sqrt, log (natural), log10, exp, floor, ceil, round(x, places=0, 'half_up' or 'half_even'), sum/mean/median/count/min/max(vector), std/var(vector, ddof=0), argmin/argmax(vector) (first zero-based index). ISO date strings: days_between(start,end) = end minus start, add_days(date,n), weekday(date) (Monday=1), days_in_month(year,month), days_in_year(year).",
    parameters: Type.Object({
      expression: Type.String({ minLength: 1, maxLength: 4096 }),
    }),
    async execute(_id, { expression }) {
      const text = calculate(expression);
      return { content: [{ type: "text", text }], details: {} };
    },
  });
}
