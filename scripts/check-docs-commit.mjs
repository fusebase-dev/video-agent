import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

// Same shape as the rules in .gitlab-ci.yml (keep those in sync): a commit or merge request
// title, or the merged merge request title in a merge commit's message.
export const docsSubject = /^docs(\([^)]+\))?: \S/;

const prettierConfigs = [
  ".prettierrc",
  ".prettierrc.json",
  ".prettierrc.yml",
  ".prettierrc.yaml",
  ".prettierrc.js",
  ".prettierrc.cjs",
  ".prettierrc.mjs",
  ".prettierrc.toml",
  "prettier.config.js",
  "prettier.config.cjs",
  "prettier.config.mjs",
];

export function isDocsPath(file) {
  const path = file.replaceAll("\\", "/");
  return (
    path.endsWith(".md") ||
    path.endsWith(".mdx") ||
    /(^|\/)(docs|changelog|work)\//.test(path)
  );
}

export function prettierConfigured(root) {
  if (prettierConfigs.some((name) => existsSync(join(root, name)))) return true;
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) return false;
  // This repo has no Prettier config file: it runs Prettier's defaults from its devDependency
  // (npm run format:check in verify:cli), so a pinned prettier package counts as configured.
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  return (
    pkg.prettier != null ||
    pkg.devDependencies?.prettier != null ||
    pkg.dependencies?.prettier != null
  );
}

export function pathsFromNameStatus(text) {
  const parts = text.split("\0");
  if (parts.at(-1) === "") parts.pop();
  const paths = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    if (!status) break;
    const kind = status[0];
    if (kind === "R" || kind === "C") paths.push(parts[i++], parts[i++]);
    else paths.push(parts[i++]);
  }
  return paths.filter(Boolean);
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}

// The merge request title GitLab writes on the third line of a merge commit:
// "Merge branch 'x' into 'main'", a blank line, the title, "See merge request …".
export function mergedTitle(message) {
  const found = /^Merge branch [^\n]+\n\n([^\n]+)/.exec(message ?? "");
  return found ? found[1].trim() : null;
}

function parentsOf(cwd, head) {
  return git(cwd, "rev-list", "--parents", "-n", "1", head)
    .trim()
    .split(/\s+/)
    .slice(1);
}

function revision(value) {
  return value && !/^0+$/.test(value) ? value : null;
}

function subjectsOf(cwd, base, head) {
  const raw = base
    ? git(cwd, "log", "--format=%s%x00", `${base}..${head}`)
    : git(cwd, "log", "-1", "--format=%s%x00", head);
  return raw
    .split("\0")
    .map((subject) => subject.trim())
    .filter(Boolean);
}

function changedPaths(cwd, base, head) {
  const raw = base
    ? git(cwd, "diff", "-z", "--name-status", base, head)
    : git(cwd, "show", "-z", "--name-status", "--pretty=format:", head);
  return pathsFromNameStatus(raw);
}

// The Prettier version pinned in package-lock.json, run through npx: no workspace install.
export function lockedPrettier(root) {
  const lock = join(root, "package-lock.json");
  if (!existsSync(lock)) return "prettier";
  const version = JSON.parse(readFileSync(lock, "utf8")).packages?.[
    "node_modules/prettier"
  ]?.version;
  return version ? `prettier@${version}` : "prettier";
}

function defaultPrettier(root, files) {
  execFileSync(
    "npx",
    [
      "--yes",
      lockedPrettier(root),
      "--check",
      "--ignore-unknown",
      // Paths .prettierignore leaves out are skipped, not an error.
      "--no-error-on-unmatched-pattern",
      "--",
      ...files,
    ],
    { cwd: root, stdio: "inherit" },
  );
}

// A docs pipeline is valid only when every non-merge commit in the push (or MR) is a docs
// commit and every changed path is documentation (markdown, docs/, changelog/, or work/).
// Prettier runs when this repo configures it.
export function checkDocsCommit({
  cwd = process.cwd(),
  env = process.env,
  runPrettier = defaultPrettier,
} = {}) {
  const head = revision(env.CI_COMMIT_SHA) ?? "HEAD";
  // A merge commit without a pipeline base is checked against its first parent.
  const parents = parentsOf(cwd, head);
  const merge = parents.length > 1;
  // The pipeline's own base first: commits before a merge in the same push or MR are checked too.
  const base =
    revision(env.CI_MERGE_REQUEST_DIFF_BASE_SHA) ??
    revision(env.CI_COMMIT_BEFORE_SHA) ??
    (merge ? parents[0] : null);
  const title = env.CI_COMMIT_TITLE ?? "";
  const mrTitle = env.CI_MERGE_REQUEST_TITLE ?? "";
  const merged = merge
    ? mergedTitle(
        env.CI_COMMIT_MESSAGE ?? git(cwd, "log", "-1", "--format=%B", head),
      )
    : null;
  if (
    !docsSubject.test(title) &&
    !docsSubject.test(mrTitle) &&
    !docsSubject.test(merged ?? "")
  ) {
    throw new Error(
      'Refusing the docs shortcut: the commit, the merge request or the merged merge request title must start with "docs:"',
    );
  }
  const subjects = subjectsOf(cwd, base, head).filter(
    (subject) => !subject.startsWith("Merge "),
  );
  const stray = subjects.filter((subject) => !docsSubject.test(subject));
  if (subjects.length === 0 || stray.length > 0) {
    throw new Error(
      `Refusing the docs shortcut: every commit in the push must start with "docs:" (${stray[0] ?? "none found"})`,
    );
  }
  const paths = changedPaths(cwd, base, head);
  const strayPaths = [...new Set(paths.filter((path) => !isDocsPath(path)))];
  if (paths.length === 0 || strayPaths.length > 0) {
    throw new Error(
      `Refusing the docs shortcut: only markdown, docs/, changelog/, and work/ may change (${strayPaths.join(", ") || "empty diff"})`,
    );
  }
  if (!prettierConfigured(cwd)) return;
  const existing = [...new Set(paths)].filter((path) =>
    existsSync(join(cwd, path)),
  );
  if (existing.length > 0) runPrettier(cwd, existing);
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  try {
    checkDocsCommit();
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
