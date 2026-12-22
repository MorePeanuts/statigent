import type { NotebookOutput } from "environment";
import { stripVTControlCharacters } from "node:util";

export const maxOutputChars = 16_000;
const headChars = 6_000;
const maxImages = 5;

// 分页和截断均按清除终端控制符后的 Unicode 码点计数。
function lengthOf(text: string) {
  let length = text.length;
  for (const _ of text.matchAll(/[\u{10000}-\u{10ffff}]/gu)) length--;
  return length;
}

function indexAt(text: string, offset: number) {
  let index = offset;
  for (const match of text.matchAll(/[\u{10000}-\u{10ffff}]/gu)) {
    if (match.index >= index) break;
    index++;
  }
  return index;
}

function textBlock(text: string) {
  return { type: "text" as const, text };
}

type ContentBlock =
  { type: "text"; text: string } | Extract<NotebookOutput, { type: "image" }>;

export function outputPage(
  outputs: NotebookOutput[],
  offset: number,
  limit: number,
) {
  let total = 0;
  let page = "";
  for (const output of outputs) {
    if (output.type !== "text") continue;
    const text = stripVTControlCharacters(output.text);
    const length = lengthOf(text);
    const start = Math.max(0, offset - total);
    const end = Math.min(length, offset + limit - total);
    if (start < end)
      page += text.slice(indexAt(text, start), indexAt(text, end));
    total += length;
  }
  if (!total) return "No text output.";
  if (offset >= total) return `End of text output (${total} characters).`;
  const end = Math.min(offset + limit, total);
  const next = end < total ? ` Next output_offset: ${end}.` : "";
  return `Characters ${offset + 1}–${end} of ${total}.${next}\n\n${page}`;
}

// 每类文本共享首尾预算，避免截断位置随 Jupyter 对标准流的分块方式变化。
function textWindow(total: number, budget: number) {
  const head = Math.floor((headChars * budget) / maxOutputChars);
  const tail = total - (budget - head);
  let position = 0;
  return (text: string, length: number) => {
    const start = position;
    position += length;
    if (total <= budget || position <= head || start >= tail) return [text, ""];
    let left = start < head ? text.slice(0, indexAt(text, head - start)) : "";
    const cut = position > tail ? indexAt(text, tail - start) : text.length;
    let right = text.slice(cut);
    // 靠近换行处时保留完整行，超长单行按字符切分。
    const last = left.lastIndexOf("\n");
    if (last >= 0 && left.length - last <= 120) left = left.slice(0, last + 1);
    const first = right.indexOf("\n");
    if (
      text[cut - 1] !== "\n" &&
      first >= 0 &&
      first < 120 &&
      first < right.length - 1
    )
      right = right.slice(first + 1);
    return [left, right];
  };
}

export function formatOutputs(outputs: NotebookOutput[]) {
  const sizes = { error: 0, result: 0, stream: 0 };
  let images = 0;
  const blocks = outputs.map((output) => {
    if (output.type === "image") {
      images++;
      return output;
    }
    const text = stripVTControlCharacters(output.text);
    const length = lengthOf(text);
    const group =
      output.kind === "error" || output.kind === "stream"
        ? output.kind
        : "result";
    sizes[group] += length;
    return { type: "text", group, text, length } as const;
  });
  // 先为异常、表达式和显式展示的结果预留空间，再分配日志。展示顺序不变。
  const afterErrors = Math.max(0, maxOutputChars - sizes.error);
  const windows = {
    error: textWindow(sizes.error, maxOutputChars),
    result: textWindow(sizes.result, afterErrors),
    stream: textWindow(sizes.stream, Math.max(0, afterErrors - sizes.result)),
  };
  const total = sizes.error + sizes.result + sizes.stream;
  const content: ContentBlock[] = [];
  let offset = 0;
  let omitted = 0;
  let seenImages = 0;
  function flushOmission() {
    if (!omitted) return;
    content.push(
      textBlock(
        `[${omitted} of ${total} characters omitted. Use notebook_status with this cell_id, output_offset=${offset - omitted} and output_limit=${Math.min(omitted, maxOutputChars)}.]`,
      ),
    );
    omitted = 0;
  }
  for (const block of blocks) {
    if (block.type === "image") {
      seenImages++;
      if (seenImages <= maxImages) {
        flushOmission();
        content.push(block);
      } else if (seenImages === maxImages + 1) {
        content.push(
          textBlock(
            `[Showing ${maxImages} of ${images} images. ${images - maxImages} omitted.]`,
          ),
        );
      }
      continue;
    }
    const [left, right] = windows[block.group](block.text, block.length);
    if (left) {
      flushOmission();
      content.push(textBlock(left));
    }
    const rightLength = lengthOf(right);
    offset += block.length - rightLength;
    omitted += block.length - lengthOf(left) - rightLength;
    if (right) {
      flushOmission();
      content.push(textBlock(right));
      offset += rightLength;
    }
  }
  flushOmission();
  return content;
}
