#!/usr/bin/env node
import { Command } from "commander";
import { evaluate } from "./commands/evaluate.js";
import { prepare } from "./commands/prepare.js";
import { resume } from "./commands/resume.js";
import { status } from "./commands/status.js";

const main = new Command("statigent").description("数据分析智能体命令行工具");
main
  .command("eval")
  .description("数据分析智能体评测")
  .addCommand(prepare)
  .addCommand(status)
  .addCommand(resume)
  .addCommand(evaluate, { isDefault: true })
  .addHelpText(
    "after",
    () => "\n默认执行 run。\n" + evaluate.helpInformation(),
  );

try {
  await main.parseAsync();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
