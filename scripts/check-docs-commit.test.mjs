import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkDocsCommit,
  docsSubject,
  isDocsPath,
  lockedPrettier,
  mergedTitle,
  pathsFromNameStatus,
  prettierConfigured,
} from "./check-docs-commit.mjs";

test("docs subjects and doc paths", () => {
  assert.equal(docsSubject.test("docs: update the readme"), true);
  assert.equal(docsSubject.test("docs(whiteboard): note the layout"), true);
  assert.equal(docsSubject.test("docs:"), false);
  assert.equal(docsSubject.test("feat: docs"), false);
  assert.equal(isDocsPath("README.md"), true);
  assert.equal(isDocsPath("apps/whiteboard/docs/business-logic.md"), true);
  assert.equal(isDocsPath("apps/whiteboard/changelog/2026-12-01.md"), true);
  assert.equal(isDocsPath("apps/whiteboard/docs/shot.png"), true);
  assert.equal(isDocsPath("apps/whiteboard/work/one-pager.md"), true);
  assert.equal(isDocsPath("work/features/notes.txt"), true);
  assert.equal(isDocsPath("apps/whiteboard/server/index.ts"), false);
  assert.deepEqual(
    pathsFromNameStatus("M\0README.md\0R100\0old.md\0README.md\0"),
    ["README.md", "old.md", "README.md"],
  );
});

test("a docs commit may change markdown only, and prettier runs when configured", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-commit-"));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: root, encoding: "utf8" },
    );
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "hello\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: start");
  const base = git("rev-parse", "HEAD").trim();
  writeFileSync(join(root, "README.md"), "hello\n\nmore\n");
  mkdirSync(join(root, "apps/whiteboard/docs"), { recursive: true });
  writeFileSync(join(root, "apps/whiteboard/docs/notes.md"), "note\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: expand");
  const head = git("rev-parse", "HEAD").trim();
  const env = {
    CI_COMMIT_SHA: head,
    CI_COMMIT_BEFORE_SHA: base,
    CI_COMMIT_TITLE: "docs: expand",
    CI_MERGE_REQUEST_TITLE: "",
    CI_MERGE_REQUEST_DIFF_BASE_SHA: "",
  };
  assert.doesNotThrow(() => checkDocsCommit({ cwd: root, env }));

  assert.equal(prettierConfigured(root), false);
  // Prettier pinned as a devDependency, with no config file, counts as configured.
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ devDependencies: { prettier: "3.6.2" } }),
  );
  assert.ok(prettierConfigured(root));
  rmSync(join(root, "package.json"));
  writeFileSync(join(root, ".prettierrc"), "{}\n");
  const seen = [];
  checkDocsCommit({
    cwd: root,
    env,
    runPrettier: (_cwd, files) => seen.push(...files),
  });
  assert.ok(seen.includes("README.md"));
  assert.ok(prettierConfigured(root));

  writeFileSync(join(root, "apps/whiteboard/server.ts"), "export {}\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: sneak code");
  const mixed = {
    ...env,
    CI_COMMIT_SHA: git("rev-parse", "HEAD").trim(),
    CI_COMMIT_TITLE: "docs: sneak code",
  };
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: mixed }),
    /only markdown/,
  );

  git("commit", "--quiet", "--allow-empty", "-m", "feat: not docs");
  const titled = { ...mixed, CI_COMMIT_SHA: git("rev-parse", "HEAD").trim() };
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: titled }),
    /every commit/,
  );
  assert.equal(lockedPrettier(root), "prettier");
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/prettier": { version: "3.6.2" } },
    }),
  );
  assert.equal(lockedPrettier(root), "prettier@3.6.2");
  rmSync(root, { recursive: true, force: true });
});

test("a merge commit of a docs merge request is checked from its first parent", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-merge-"));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: root, encoding: "utf8" },
    );
  const sha = (ref = "HEAD") => git("rev-parse", ref).trim();
  const merge = (branch, title) => {
    git("switch", "--quiet", "main");
    // An unrelated commit on main first, so the merge is a real merge commit.
    writeFileSync(join(root, `base-${branch}.md`), "x\n");
    git("add", ".");
    git("commit", "--quiet", "-m", `docs: main before ${branch}`);
    const before = sha();
    const message = `Merge branch '${branch}' into 'main'\n\n${title}\n\nSee merge request group/repo!1`;
    git("merge", "--quiet", "--no-ff", branch, "-m", message);
    return {
      CI_COMMIT_SHA: sha(),
      CI_COMMIT_BEFORE_SHA: before,
      CI_COMMIT_TITLE: `Merge branch '${branch}' into 'main'`,
      CI_COMMIT_MESSAGE: message,
    };
  };
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "hello\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: start");

  git("switch", "--quiet", "-c", "doc-fix");
  writeFileSync(join(root, "README.md"), "hello again\n");
  git("commit", "--quiet", "-am", "docs: fix the readme");
  assert.doesNotThrow(() =>
    checkDocsCommit({
      cwd: root,
      env: merge("doc-fix", "docs: fix the readme"),
    }),
  );

  git("switch", "--quiet", "-c", "sneak", "main");
  writeFileSync(join(root, "server.ts"), "export {}\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: a note");
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: merge("sneak", "docs: a note") }),
    /only markdown/,
  );

  git("switch", "--quiet", "-c", "mixed", "main");
  writeFileSync(join(root, "notes.md"), "n\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "chore: notes");
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: merge("mixed", "docs: notes") }),
    /every commit/,
  );

  git("switch", "--quiet", "-c", "code", "main");
  writeFileSync(join(root, "more.md"), "m\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: more");
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: merge("code", "feat: more") }),
    /title must start/,
  );

  // A squash merge is one commit whose subject is the merge request title.
  git("switch", "--quiet", "main");
  writeFileSync(join(root, "squash.md"), "s\n");
  git("add", ".");
  const before = sha();
  git("commit", "--quiet", "-m", "docs: squashed change");
  assert.doesNotThrow(() =>
    checkDocsCommit({
      cwd: root,
      env: {
        CI_COMMIT_SHA: sha(),
        CI_COMMIT_BEFORE_SHA: before,
        CI_COMMIT_TITLE: "docs: squashed change",
      },
    }),
  );
  rmSync(root, { recursive: true, force: true });
});

test("the merged merge request title is read from a merge commit message", () => {
  assert.equal(
    mergedTitle(
      "Merge branch 'a' into 'main'\n\ndocs(lead): sync\n\nSee merge request g/r!1",
    ),
    "docs(lead): sync",
  );
  assert.equal(mergedTitle("docs: plain commit"), null);
  assert.equal(mergedTitle("Merge branch 'a' into 'main'"), null);
});

test("code before a merge in the same push or merge request is still checked", () => {
  const root = mkdtempSync(join(tmpdir(), "docs-premerge-"));
  const git = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
      { cwd: root, encoding: "utf8" },
    );
  const sha = (ref = "HEAD") => git("rev-parse", ref).trim();
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(root, "README.md"), "hello\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "docs: start");
  const start = sha();
  git("switch", "--quiet", "-c", "feature");
  writeFileSync(join(root, "app.ts"), "export {}\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "feat: code");
  git("switch", "--quiet", "main");
  writeFileSync(join(root, "README.md"), "hello again\n");
  git("commit", "--quiet", "-am", "docs: on main");
  git("switch", "--quiet", "feature");
  git(
    "merge",
    "--quiet",
    "--no-ff",
    "main",
    "-m",
    "Merge branch 'main' into 'feature'\n\ndocs: sync\n\nSee merge request g/r!2",
  );
  // A docs-titled merge request whose branch has code, then main merged in.
  const mr = {
    CI_COMMIT_SHA: sha(),
    CI_MERGE_REQUEST_DIFF_BASE_SHA: start,
    CI_COMMIT_TITLE: "Merge branch 'main' into 'feature'",
    CI_MERGE_REQUEST_TITLE: "docs: x",
  };
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: mr }),
    /every commit|only markdown/,
  );
  // A branch push of code and a docs merge on top.
  const push = {
    CI_COMMIT_SHA: sha(),
    CI_COMMIT_BEFORE_SHA: start,
    CI_COMMIT_TITLE: "Merge branch 'main' into 'feature'",
    CI_COMMIT_MESSAGE:
      "Merge branch 'main' into 'feature'\n\ndocs: sync\n\nSee merge request g/r!2",
  };
  assert.throws(
    () => checkDocsCommit({ cwd: root, env: push }),
    /every commit|only markdown/,
  );
  rmSync(root, { recursive: true, force: true });
});

test(".gitlab-ci.yml uses the same patterns as this script", () => {
  const ci = readFileSync(
    new URL("../.gitlab-ci.yml", import.meta.url),
    "utf8",
  );
  const subject = docsSubject.source.slice(1);
  assert.ok(
    ci.includes(`$CI_COMMIT_TITLE =~ /^${subject}/`),
    "CI_COMMIT_TITLE rule",
  );
  assert.ok(
    ci.includes(`$CI_MERGE_REQUEST_TITLE =~ /^${subject}/`),
    "CI_MERGE_REQUEST_TITLE rule",
  );
  assert.ok(
    ci.includes(
      `$CI_COMMIT_MESSAGE =~ /\\AMerge branch [^\\n]+\\n\\n${subject}/`,
    ),
    "merge commit rule",
  );
});
