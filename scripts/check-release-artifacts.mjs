import fs from "node:fs/promises";
const { version } = JSON.parse(await fs.readFile("package.json", "utf8"));
if (process.env.CI_COMMIT_TAG !== `v${version}`)
  throw Error("Release tag must match package.json version.");
const extension = JSON.parse(
  await fs.readFile("dist/extension/build.json", "utf8"),
);
if (extension.version !== version)
  throw Error("Extension artifact version mismatch.");
const packages = await fs.readdir("dist/cli");
for (const name of ["fusebase-video-agent", "internal-video-agent"])
  if (!packages.includes(`${name}-${version}.tgz`))
    throw Error(`CLI archive ${name}-${version}.tgz is required.`);
console.log(
  `Version ${version}: CLI and extension artifacts verified. npm publication runs only in publish:npm:public on a protected stable tag.`,
);
