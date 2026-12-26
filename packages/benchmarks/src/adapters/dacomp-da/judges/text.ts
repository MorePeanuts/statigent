import { Type } from "typebox";
import type { JudgeClient } from "../../../judges/types.js";
import { comparisonInstructions, dimension } from "./gsb.js";

const instructions = `You are an expert reviewer of data-analysis reports. Compare the following candidate report with the baseline report.
Evaluate two aspects in detail:
1. Readability and clarity.
2. Analytical professionalism and depth.

For each aspect, assign a score in the range -10 to 10.
Guidelines:
- All analysis is comparative: judge the candidate relative to the baseline.
- -10: the candidate is dramatically worse on this aspect.
- 0: the candidate matches the baseline on this aspect.
- +10: the candidate is dramatically better on this aspect.
- The total score equals the sum of sub-dimension scores (sub-dimension ranges add up to -10~10).
- If both reports are uniformly weak or uniformly strong on a given aspect, explain this and keep the score near 0 instead of using extreme positive or negative values.
- Do not double-count the same issue in multiple sub-dimensions; reflect each issue mainly in the most relevant sub-dimension.

Readability (text-only) can be judged via:
- Conveying complex information concisely (e.g., clean and elegant format, bold/italic highlights) — score range -4~4.
- Logical flow and paragraph organization (headings, lists, progressive storytelling) — score range -3~3.
- Emphasizing key takeaways or action items in the narrative — score range -2~2.
- Concise wording without redundancy; do not reward verbosity. Longer text that does not improve clarity or understanding should not increase the score — score range -1~1.

Analytical professionalism can be judged via:
- Multi-angle analysis that considers different segments/scenarios — score range -4~4.
- Professional reasoning with clear conclusions and sufficient evidence — score range -3~3.
- Practical and grounded insights that are consistent with the provided data and business context, and that support decisions; avoid fabricated numbers or unjustified claims — score range -2~2.
- Anticipation of potential impact, with a clear explanation of likely direction and rationale rather than vague statements — score range -1~1.

${comparisonInstructions}`;

const resultSchema = Type.Object(
  { readability: dimension, analyticalDepth: dimension },
  { additionalProperties: false },
);

export function judgeText(
  client: JudgeClient,
  candidate: string,
  reference: string,
) {
  return client({
    instructions,
    input: { candidate, reference },
    resultSchema,
  });
}
