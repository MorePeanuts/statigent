#!/usr/bin/env node
import { defineCommand, runMain } from "citty";
import { prepare } from "./commands/prepare.js";
import { status } from "./commands/status.js";

const evaluation = defineCommand({
  meta: { name: "eval", description: "数据分析智能体评测" },
  subCommands: { prepare, status },
});

const main = defineCommand({
  meta: { name: "statigent", description: "数据分析智能体命令行工具" },
  subCommands: { eval: evaluation },
});

await runMain(main);
