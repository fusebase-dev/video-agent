# Contributing to FuseBase Video Agent

Thank you for your interest in FuseBase Video Agent. This guide covers how to report a problem, propose a change and run the project locally.

## How this repository is maintained

FuseBase Video Agent is developed in FuseBase's internal repository. A version tag (`v<version>`) exports the public tree to this repository and pushes the same tag. Commits on the internal `main` branch are not mirrored here. Releases are published from that tag.

Because of that:

- Issues are welcome here and are read by the maintainers.
- Pull requests are welcome too. A maintainer reviews it here; an accepted change is applied to the internal repository with you credited as the author (`Co-authored-by:`), and it comes back to this repository through the export. Your pull request is then closed with a link to the commit that carries it.
- Please open an issue before a large change, so we can agree on the approach before you spend time on it.

## Reporting a security problem

Do not open a public issue for a vulnerability or a leaked credential. Use **Report a vulnerability** on the repository's Security tab (GitHub private vulnerability reporting). We answer there.

## Reporting a bug

Use the **Bug report** issue template. The most useful reports include:

- the package version (`npm ls @fusebase/video-agent`) or the commit you run from, and your operating system;
- the output of `npx video-agent doctor`;
- the command you ran and its full output;
- a minimal scene plan that shows the problem, with any private paths, keys and URLs removed.

Never attach API keys, `.env` files, browser storage state or recordings that show private data.

## Development setup

Requires Node 22 or newer, Python 3.10 or newer, and FFmpeg with `libx264`, AAC, `drawtext`, `loudnorm` and `tpad`, plus `ffprobe`. See the [README](README.md#local-setup) for platform notes.

```sh
npm ci
node bin/video-agent.mjs doctor
npm test
npm run format:check
```

Integration tests that need media tools, a browser or provider keys are separate (`npm run test:media`, `npm run test:record`, `npm run test:publish`). Run the ones that cover your change and say in the pull request which ones you ran.

Keep credentials in the environment or in an `.env` file outside the repository (`node --env-file=/absolute/path/to/private/.env …`). Generated media, run evidence and storage state belong in the ignored `output/` directory and must never be committed.

## Making a change

- Keep a change focused on one problem. Add or update tests for the behaviour you change.
- Run `npm test` and `npm run format:check` (Prettier) before you push.
- Write commit messages in the [Conventional Commits](https://www.conventionalcommits.org/) form, for example `fix(render): keep chapter starts after a trimmed scene` or `docs: explain profile selection`. Use `docs:` only when the change is documentation alone.
- Keep stable guide, video and chapter IDs unchanged in existing examples and schemas.
- Update the README or the documents under `docs/` when you change a command, an option or a file format.

## Licence of contributions

FuseBase Video Agent is licensed under the [Apache License 2.0](LICENSE). By submitting a contribution you agree that it is licensed under the same terms, as described in section 5 of the licence. Only submit work you have the right to license this way.
