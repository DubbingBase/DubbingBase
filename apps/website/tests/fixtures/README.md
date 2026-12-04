# Test fixtures

## `schemaorg-context.jsonld`

A pinned copy of the schema.org JSON-LD context, so the structured-data tests never reach the
network (see `tests/pages/json-ld-schema.test.ts`).

- Source: <https://schema.org/docs/jsonldcontext.jsonld>
- Fetched: 2026-12-04
- schema.org release: 30.1 (<https://schema.org/version/latest>)
- Size: about 210 KB (3,103 terms)

The file is stored as published, including its `@vocab`. The test drops `@vocab` before using it, so
a term that schema.org does not define is not silently mapped into the vocabulary and fails the
expansion instead.

To refresh it, download the URL above, update the date and release here, and run the tests: a
property that schema.org renamed or removed is reported by the test.
