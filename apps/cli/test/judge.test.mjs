import assert from "node:assert/strict";
import test from "node:test";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { createModelJudge } from "../dist/judge.js";

test("报告评分按 benchmark 的 schema 校验分数并保留评语", async (t) => {
  const request = {
    instructions:
      "Rate the report's accuracy from 1 to 5 and explain the score.",
    input: {
      report: "April revenue increased by 20%.",
      data: [
        { month: "March", revenue: 100 },
        { month: "April", revenue: 120 },
      ],
    },
    resultSchema: Type.Object(
      {
        accuracy: Type.Integer({ minimum: 1, maximum: 5 }),
        comment: Type.String(),
      },
      { additionalProperties: false },
    ),
  };
  const expected = {
    accuracy: 5,
    comment: "The reported increase matches the data.",
  };
  const responses = [{ accuracy: 6, comment: "Outside the rubric." }, expected];
  t.mock.method(ModelRuntime, "create", async () => ({
    getModel: () => ({}),
    completeSimple: async (_, context, options) => {
      assert.equal(options.reasoning, "low");
      assert.ok(!("temperature" in options));
      assert.deepEqual(JSON.parse(context.messages[0].content), request.input);
      assert.deepEqual(context.tools[0].parameters, request.resultSchema);
      return {
        stopReason: "toolUse",
        content: [
          {
            type: "toolCall",
            name: "submit_verdict",
            arguments: responses.shift(),
          },
        ],
      };
    },
  }));
  const judge = await createModelJudge("test/judge");
  assert.deepEqual(await judge(request), expected);
  assert.equal(responses.length, 0);
});
