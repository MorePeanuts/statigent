export class InvalidSubmission extends Error {}

interface ColumnMetric {
  add(actual: string, prediction: string): void;
  score(): number;
}

type NumericMetric = (actual: number, prediction: number) => number;

function numberValue(raw: string, prediction: boolean) {
  if (/^true$/i.test(raw)) return 1;
  if (/^false$/i.test(raw)) return 0;
  const value = Number(raw);
  if (
    !raw.trim() ||
    !Number.isFinite(value) ||
    /^[+-]?0[xob]/i.test(raw.trim())
  ) {
    if (prediction) throw new InvalidSubmission("预测值必须是有限数值");
    throw new Error("标准答案中存在无效数值");
  }
  return value;
}

function average(
  value: (actual: string, prediction: string) => number,
  finish = (x: number) => x,
): ColumnMetric {
  let sum = 0;
  let correction = 0;
  let count = 0;
  return {
    add(actual, prediction) {
      // 补偿大样本累计平方误差时丢失的低位。
      const increment = value(actual, prediction) - correction;
      const next = sum + increment;
      correction = next - sum - increment;
      sum = next;
      count++;
    },
    score: () => finish(sum / count),
  };
}

function numeric(value: NumericMetric, finish?: (x: number) => number) {
  return average(
    (a, p) => value(numberValue(a, false), numberValue(p, true)),
    finish,
  );
}

// 只有需要排序或比较整个分布的指标保留数值序列。
function vectors(
  compute: (actual: number[], predictions: number[]) => number,
): ColumnMetric {
  const actual: number[] = [];
  const predictions: number[] = [];
  return {
    add(a, p) {
      actual.push(numberValue(a, false));
      predictions.push(numberValue(p, true));
    },
    score: () => compute(actual, predictions),
  };
}

function mean(values: number[]) {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function ranks(values: number[]) {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const result = new Array<number>(values.length);
  for (let start = 0; start < order.length;) {
    let end = start + 1;
    while (end < order.length && values[order[end]] === values[order[start]])
      end++;
    const rank = (start + 1 + end) / 2;
    for (let i = start; i < end; i++) result[order[i]] = rank;
    start = end;
  }
  return result;
}

function auc(actual: number[], predictions: number[]) {
  const rank = ranks(predictions);
  let positives = 0;
  let sum = 0;
  for (const [i, value] of actual.entries()) {
    if (value === 1) {
      positives++;
      sum += rank[i];
    }
  }
  const negatives = actual.length - positives;
  if (!positives || !negatives) throw new Error("AUC 标准答案需要包含两个类别");
  return (sum - (positives * (positives + 1)) / 2) / (positives * negatives);
}

// Porto Seguro 的官方脚本按原始行号打破同分，不能用带平均秩的 AUC 替代。
function gini(actual: number[], predictions: number[]) {
  const order = predictions
    .map((_, i) => i)
    .sort((a, b) => predictions[b] - predictions[a]);
  let cumulative = 0;
  let area = 0;
  for (const i of order) {
    cumulative += actual[i];
    area += cumulative;
  }
  return (area / cumulative - (actual.length + 1) / 2) / actual.length;
}

function pearson(a: number[], b: number[]) {
  const x = mean(a);
  const y = mean(b);
  let xx = 0,
    yy = 0,
    xy = 0;
  for (let i = 0; i < a.length; i++) {
    const dx = a[i] - x;
    const dy = b[i] - y;
    xx += dx * dx;
    yy += dy * dy;
    xy += dx * dy;
  }
  if (b.every((value) => value === b[0])) return NaN;
  return xy / Math.sqrt(xx * yy);
}

function kappa(a: number[], b: number[], fixedScale: boolean) {
  if (b.some((v) => !Number.isInteger(v) || (fixedScale && (v < 0 || v >= 10))))
    throw new InvalidSubmission("Kappa 预测值必须是有效的整数类别");
  // sklearn 使用实际出现的有序类别；葡萄酒质量竞赛使用固定的 0～9 级。
  if (!fixedScale) {
    const labels = [...new Set([...a, ...b])].sort((x, y) => x - y);
    const indices = new Map(labels.map((label, i) => [label, i]));
    a = a.map((label) => indices.get(label)!);
    b = b.map((label) => indices.get(label)!);
  }
  const expected =
    mean(a.map((x) => x * x)) +
    mean(b.map((x) => x * x)) -
    2 * mean(a) * mean(b);
  return 1 - mean(a.map((x, i) => (x - b[i]) ** 2)) / expected;
}

function f1(binary: boolean): ColumnMetric {
  const counts = new Map<number, { total: number; matches: number }>();
  function count(label: number) {
    let group = counts.get(label);
    if (!group) {
      group = { total: 0, matches: 0 };
      counts.set(label, group);
    }
    group.total++;
    return group;
  }
  return {
    add(actual, prediction) {
      const a = numberValue(actual, false);
      const p = numberValue(prediction, true);
      if (!Number.isInteger(p) || (binary && p !== 0 && p !== 1))
        throw new InvalidSubmission("F1 需要离散类别预测");
      const group = count(a);
      count(p);
      if (a === p) group.matches++;
    },
    score() {
      const labels = binary ? [1] : [...counts.keys()];
      return mean(
        labels.map((label) => {
          const group = counts.get(label);
          return group ? (2 * group.matches) / group.total : 0;
        }),
      );
    },
  };
}

function accuracy() {
  return average((a, p) => {
    if (!Number.isFinite(Number(a)) && !/^(true|false)$/i.test(a))
      return Number(a === p);
    const value = numberValue(p, true);
    if (!Number.isInteger(value))
      throw new InvalidSubmission("准确率需要离散类别预测");
    return Number(numberValue(a, false) === value);
  });
}

function jaccard(a: string, b: string) {
  const words = (text: string) =>
    new Set(text.trim().toLowerCase().split(/\s+/));
  const actual = words(a);
  const predicted = words(b);
  const overlap = [...actual].filter((word) => predicted.has(word)).length;
  return overlap / (actual.size + predicted.size - overlap);
}

function smape(a: number, p: number) {
  const denominator = Math.abs(a) + Math.abs(p);
  return denominator === 0 ? 0 : (2 * Math.abs(p - a)) / denominator;
}

function logLoss(columns: number) {
  return numeric((a, p) => {
    if (p < 0 || p > 1)
      throw new InvalidSubmission("预测概率必须在 0 到 1 之间");
    const probability = Math.min(
      1 - Number.EPSILON,
      Math.max(Number.EPSILON, p),
    );
    if (columns === 1)
      return a === 1 ? -Math.log(probability) : -Math.log1p(-probability);
    return -a * Math.log(probability);
  });
}

export const metrics = {
  accuracy,
  // 单标签多分类的 micro F1 等于准确率。
  microF1: accuracy,
  macroF1: () => f1(false),
  f1: () => f1(true),
  rocAuc: () => vectors(auc),
  normalizedGini: () => vectors((a, p) => gini(a, p) / gini(a, a)),
  pearson: () => vectors(pearson),
  spearman: () => vectors((a, p) => pearson(ranks(a), ranks(p))),
  quadraticKappa: () => vectors((a, p) => kappa(a, p, false)),
  quadraticKappa10: () => vectors((a, p) => kappa(a, p, true)),
  logLoss,
  mae: () => numeric((a, p) => Math.abs(a - p)),
  mse: () => numeric((a, p) => (a - p) ** 2),
  rmse: () => numeric((a, p) => (a - p) ** 2, Math.sqrt),
  rmsle: () =>
    numeric((a, p) => {
      if (p <= -1) throw new InvalidSubmission("RMSLE 预测值必须大于 -1");
      return (Math.log1p(a) - Math.log1p(p)) ** 2;
    }, Math.sqrt),
  smape: () => numeric(smape),
  smapePercent: () => numeric(smape, (value) => 100 * value),
  medianAbsoluteError: () =>
    vectors((a, p) => {
      const errors = a.map((x, i) => Math.abs(x - p[i])).sort((x, y) => x - y);
      const mid = Math.floor(errors.length / 2);
      return errors.length % 2
        ? errors[mid]
        : (errors[mid - 1] + errors[mid]) / 2;
    }),
  r2: () =>
    vectors((a, p) => {
      const center = mean(a);
      const variance = a.reduce((sum, x) => sum + (x - center) ** 2, 0);
      const residual = a.reduce((sum, x, i) => sum + (x - p[i]) ** 2, 0);
      return 1 - residual / variance;
    }),
  jaccard: () => average(jaccard),
  // 官方 MPA@3 只判断前三个候选中是否包含正确类别。
  mpaAt3: () => average((a, p) => Number(p.trim().split(/\s+/, 3).includes(a))),
};
