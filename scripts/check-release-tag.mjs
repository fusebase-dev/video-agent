import fs from "node:fs/promises";
const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
const tag = process.env.CI_COMMIT_TAG;
if (tag !== `v${version}`)
  throw Error("Release tag must match package.json version.");
if (
  /^v\d+\.\d+\.\d+$/.test(tag) &&
  process.env.CI_COMMIT_REF_PROTECTED !== "true"
)
  throw Error(
    "Production release tags must be protected; configure the v* tag policy first.",
  );
console.log(
  `Release ${tag} validated. This job creates no tag, deployment or publication.`,
);
