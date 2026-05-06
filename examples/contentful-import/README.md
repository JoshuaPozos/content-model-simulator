# contentful-import Example

Bridge from local simulation to a real Contentful migration. Define a content
model, simulate it offline, then export a JSON bundle that the official
[`contentful-import`](https://github.com/contentful/contentful-import) CLI
consumes — so you push to Contentful with their tool, not ours.

> **The simulator never connects to Contentful.** `cms-sim to-import` only
> writes a JSON file. You run `contentful-import` yourself when ready.

## What's in here

```
schemas/
  category.js       Simple CT — name + slug (unique validation)
  author.js         Symbol + Text + Link:Asset, regexp-validated email
  blogPost.js       The interesting one — required fields, RichText, enum
                    validation, single Link, Array<Link>, size validation,
                    multi-locale
```

The schemas are designed to exercise everything `to-import` touches: required
fields, link references (single + array), validations (`unique`, `regexp`,
`in`, `linkContentType`, `size`), localized vs non-localized fields,
RichText, Asset links.

## End-to-end workflow

```bash
# 1. Simulate locally with mock data, multi-locale
npx cms-sim --schemas=examples/contentful-import/schemas/ \
  --output=./output/blog \
  --name=blog \
  --locales=en-US,es-MX \
  --entries-per-type=4 \
  --json

# 2. Inspect the simulation in the browser (optional but recommended)
npx cms-sim --schemas=examples/contentful-import/schemas/ \
  --output=./output/blog --name=blog --locales=en-US,es-MX --open

# 3. Iterate on schemas/ until the simulation looks right.
#    `to-import` will refuse to export if the simulation has errors.

# 4. Export the bundle for contentful-import
npx cms-sim to-import \
  --input=./output/blog \
  --schemas=examples/contentful-import/schemas/ \
  --output=./bundle.json

# 5. Push to Contentful with their official tool (NOT cms-sim)
npx contentful-import \
  --space-id=YOUR_SPACE \
  --management-token=$CMA_TOKEN \
  --content-file=./bundle.json
```

A run with the schemas in this directory produces:

```
contentTypes: 3
entries:      12 (draft)
assets:       16
locales:      en-US, es-MX
bundle:       ~47 KB
```

## Flag reference

```bash
cms-sim to-import \
  --input=<sim-dir>          # required — output dir from a previous simulate run
  --schemas=<dir>            # required — same schemas dir you used to simulate
  --output=<file.json>       # required — where to write the bundle
  --space-id=<id>            # default: __simulation__
  --environment=<id>         # default: master
  --publish                  # mark all entries/assets as published on import
                             # (default: import as draft)
  --allow-errors             # export even if simulation has errors
                             # (default: refuse, fix the model first)
```

### `--publish` vs default draft

`contentful-import` reads `sys.publishedVersion` as a "publish me" flag
(truthy = publish on import; absent = leave as draft). The simulator has no
notion of publish state, so we default to **draft** — you can review entries
in the Contentful UI before publishing. Pass `--publish` if you want
everything live immediately.

### `--space-id` / `--environment`

Placeholders that fill `sys.space` and `sys.environment` on every entity.
`contentful-import` ignores these (the destination is set via its own
`--space-id` flag), but they're required by the JSON schema. Defaults are
fine for most cases; override if you want the bundle to read more naturally
when inspected by hand.

### `--allow-errors`

The export refuses by default if the simulation reported errors. This keeps
the bridge honest: don't ship a model the simulator already flagged as
broken. Pass `--allow-errors` to override (rarely the right call).

## What gets exported

| Entity | Source | Notes |
|---|---|---|
| `contentTypes` | `--schemas` directory | Full fidelity: validations, defaultValues, descriptions |
| `entries` | `<sim-dir>/entries/*.json` | Locale-wrapped fields, `{sys:{...}}` link shape, `contentType` link |
| `assets` | `<sim-dir>/assets.json` | Title + file metadata in `baseLocale` |
| `locales` | `<sim-dir>/manifest.json` | All locales with default flag set |

Editor interfaces, tags, roles, and webhooks are intentionally out of scope.
Contentful auto-creates default editor interfaces server-side; the others
aren't part of a content-model migration.

## Validation gate

The default behavior:

```
$ cms-sim to-import --input=./broken-sim --schemas=./schemas --output=bundle.json
Error: Refusing to export: simulation has 3 error(s). Fix them, or pass
{ allowErrors: true } to override.
```

This is intentional. A v0.4.0 design principle: the simulator is the
checkpoint. If `cms-sim --schemas=...` reports red, don't bridge to a real
Contentful environment.

## Using the programmatic API

```js
import { simulate, SchemaRegistry, generateMockData, toContentfulImport }
  from 'content-model-simulator';
import { writeFileSync } from 'node:fs';

const schemas = new SchemaRegistry();
await schemas.loadFromDirectory('./schemas');

const { documents, assets } = generateMockData(schemas, {
  entriesPerType: 4,
  locales: ['en-US', 'es-MX'],
});

const report = simulate({
  documents, schemas, assets,
  options: { name: 'blog', locales: ['en-US', 'es-MX'] },
});

const bundle = toContentfulImport(report, schemas, {
  spaceId: 'real-space',
  publish: false,
});

writeFileSync('./bundle.json', JSON.stringify(bundle, null, 2));
```
