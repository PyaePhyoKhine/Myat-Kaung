// Writes RELEASE-MANIFEST.json from the files Git has staged, or checks it with --check.
// Hashes come from Git's stored content, so Windows line endings do not change them.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const NAME = "RELEASE-MANIFEST.json";
const git = (...args) => execFileSync("git", args, { maxBuffer: 64 * 1024 * 1024 });

const files = git("ls-files", "-z")
  .toString("utf8")
  .split("\0")
  .filter((file) => file && file !== NAME)
  .sort()
  .map((file) => ({ path: file, sha256: createHash("sha256").update(git("show", `:${file}`)).digest("hex") }));

const previous = JSON.parse(readFileSync(NAME, "utf8").replace(/^\uFEFF/, ""));

if (process.argv.includes("--check")) {
  const listed = new Map(previous.files.map((row) => [row.path, row.sha256]));
  const wrong = files.filter((row) => listed.get(row.path) !== row.sha256).map((row) => row.path);
  const gone = [...listed.keys()].filter((file) => !files.some((row) => row.path === file));
  if (wrong.length || gone.length) {
    for (const file of wrong) console.error(`changed or not listed: ${file}`);
    for (const file of gone) console.error(`listed but missing: ${file}`);
    process.exit(1);
  }
  console.log(`${NAME} matches ${files.length} files`);
} else {
  writeFileSync(NAME, `${JSON.stringify({ ...previous, files }, null, 2)}\n`);
  console.log(`${NAME} written for ${files.length} files`);
}
