# Personalized demos: first increment

Implemented: a versioned, reviewed real estate website scenario template,
plain-text agency/city parameters, stable step IDs, persistence in existing
owner-scoped projects, and dependency-aware recording invalidation. Open Guide
assistant, connect in Settings, expand **Start a personalized demo**, enter an
agency and city, then create and review the scenario. It is editable and
exportable using existing scenario controls. No website actions occur here.

## API

Personal authenticated sessions (service tokens remain jobs-only):

- `GET /v1/demo-templates`: available template revisions and execution limits.
- `POST /v1/demo-plans`: compile a preview; no writes or AI charges.
- `POST /v1/projects`: optionally accept a validated `scenario` with `title`;
  both are saved atomically under the authenticated owner.

Compile body:

```json
{
  "templateId": "real-estate-site",
  "templateRevision": 1,
  "parameters": { "agency": "Acme Realty", "city": "Austin" }
}
```

For an invalidation preview, submit `{ "previous": <compile body>, "next":
<compile body> }` to `/v1/demo-plans`. Both inputs are recompiled from the trusted
template. Changed steps and downstream dependencies require recording;
unchanged steps are only `reuse-candidate`. No client-supplied fingerprint is
accepted as evidence. Reuse must subsequently verify artifact integrity,
adapter/environment revision and compatible starting state. This increment does
not execute partial capture, reuse media or automatically publish anything.

## Next acceptance gate: one real product

1. Select the target product, approved dev workspace and destination folder.
2. Place its trusted adapter in the product repository. Pin adapter and product
   revisions; define fixture preparation/reset separately from recorded actions.
3. Prepare fictional listings, agency and contact data before capture. Resolve
   current locators and assert real outcomes at every step. The template is an
   initial intent, not evidence that Sites already exposes a specific feature.
4. Add a dedicated browser-worker image and registered adapter job type. Accept
   IDs/parameters and secret references, never executable code or arbitrary URLs.
   Keep browser access separate from publication credentials; bound execution,
   concurrency and egress. Interrupted mutations require explicit reconciliation.
5. Pass the verified clips into the existing render API with server Marin speech.
   Preserve a receipt linking template, parameters, scenario, adapter and build.
6. Review and explicitly publish through the existing Notes v3 flow. Verify the
   returned shared page and media audience; current public attachment URLs are
   unsuitable for confidential personalized demos.
7. Change city, record dependent scenes, assemble a new immutable revision and
   verify the result. Then change agency and verify the full invalidation path.

Not implemented by this increment: autonomous server browsing, fixture reset,
AI template selection, Jira retrieval, selective media reuse, scenario-version
comparison UI, OAuth, private media delivery or a completed live demo. The CLI
and existing render/replay/publication contracts remain independent.

Checks: root tests cover parameter validation and invalidation; the API test
covers authentication, atomic scenario creation and cross-tenant isolation.
