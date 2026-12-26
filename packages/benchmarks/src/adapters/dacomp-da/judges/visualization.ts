import type { JudgeClient, JudgeImage } from "../../../judges/types.js";
import { comparisonInstructions, dimension } from "./gsb.js";

const instructions = `You are a senior data visualization and analytics report reviewer. You must compare the candidate report against the baseline **only on the "Insight Presentation & Visualization" dimension**. Ignore all other aspects such as reasoning correctness, business impact, or modeling choices.

Evaluate whether the visualizations are professional and visually appealing, using the following three sub-dimensions (final score = sum of them, range -10 ~ +10):
1. Visual clarity & professionalism (-4 ~ +4): Judge whether the visuals look professional, clean, and aesthetically pleasing while remaining easy to read. Consider whether titles, axes, legends, and labels are complete and clear; font sizes and line weights are appropriate; color choices and contrast are harmonious and not overly flashy; layout, alignment, and spacing are well organized; and unnecessary decorations or chartjunk are avoided.
2. Chart appropriateness & accuracy (-3 ~ +3): Check whether chart types and encodings match the data and analytical task (trend, comparison, composition, distribution, correlation, etc.); axis scales, sorting, and grouping are sensible; there is no misleading design (e.g., truncated axes, exaggerated 3D effects, or arbitrary dual axes); and plotted values and proportions are accurate and consistent with the written conclusions.
3. Text–visual synergy & insightfulness (-3 ~ +3): Assess whether the narrative explicitly references and explains the charts (e.g., "as shown by the blue bar in Figure 2"), highlights key trends, outliers, and segment differences rather than merely restating numbers, and whether the visuals help readers quickly grasp and trust the main insights instead of being decorative or disconnected from the text.

All scores are relative (candidate vs baseline). Negative = clearly worse, zero = comparable, positive = better. When either report contains images, you must use both the visuals and the surrounding text to form your judgment. If both reports have very weak visualization (almost no charts or only very rough visuals), state this in your analysis and keep scores near 0 instead of assigning extreme values.

${comparisonInstructions}`;

export function judgeVisualization(
  client: JudgeClient,
  candidate: string,
  reference: string,
  images: readonly JudgeImage[],
) {
  return client({
    instructions,
    input: { candidate, reference },
    images,
    resultSchema: dimension,
  });
}
