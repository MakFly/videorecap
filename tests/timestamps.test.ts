import { expect, test } from "bun:test";
import { formatStamp, snapStamps, transcriptStamps } from "../src/pipeline/timestamps.ts";

const transcript = "[00:00] intro\n[31:29] branches\n[31:32] process\n[75:12] late\n";

test("formatStamp pads minutes and keeps minutes above 59", () => {
  expect(formatStamp(0)).toBe("[00:00]");
  expect(formatStamp(75 * 60 + 12)).toBe("[75:12]");
});

test("a rounded stamp moves to the previous transcript line", () => {
  const known = transcriptStamps(transcript);
  expect(snapStamps("- [31:31] deux branches", known)).toBe("- [31:29] deux branches");
});

test("known stamps stay, a stamp before the first line goes to the first line", () => {
  const known = transcriptStamps("[00:05] a\n[00:09] b\n");
  expect(snapStamps("[00:09] et [00:01]", known)).toBe("[00:09] et [00:05]");
});
