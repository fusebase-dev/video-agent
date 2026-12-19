# Public catalogs

The CLI reads a catalog from a folder on the user's machine. It does not download one, and it does not publish one unless the user runs a sync.

An agent in that project can follow the public skill. From the project directory:

```sh
video-agent skill install
```

That copies `skills/video-agent/SKILL.md` from the installed package into `.agents/skills/video-agent/` and `.cursor/skills/video-agent/`. The skill only describes the public CLI and the local catalog. It does not replace a project's own instructions.

## Layout

```text
catalog.json
guides/<product>/<id>/<id>.scenario.json
mockups/<id>/mockup.json
mockups/<id>/src/
```

A scenario that plays inside a mockup pins it:

```json
"mockup": { "id": "morning-table", "revision": 1 }
```

```sh
video-agent mockups inspect morning-table --mockup-library ./mockups
video-agent scenarios sync ./guides/morning-table \
  --mockup-library ./mockups --collection morning-table --offline
```

## Sharing

A catalog can stay private. To offer a mockup or a scenario to other people, open an issue on [fusebase-dev/video-agent](https://github.com/fusebase-dev/video-agent/issues) first.

Customer data, credentials and live product URLs are not accepted. The mockup must run on localhost, stay under 100 files and 2 MiB, and must not call out to a network.
