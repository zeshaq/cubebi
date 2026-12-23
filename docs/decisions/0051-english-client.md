# 0051. English client text and extraction

**Accepted on 2026-12-24.** Records the owner's O7 decision of 2026-12-05.

## Context

Version 1.0 ships in English. Future translators will need to find labels, accessibility text and messages,
including those that interpolate a report title or count.

## Decision

Keep the client in English with a left-to-right interface. Write new messages as complete strings, preferably
in the module's `strings` object. Use a template literal for substitutions. Keep values such as report names,
query results and time zone identifiers separate from the English copy.

After installing the locked platform development dependencies, run the following from the repository root.

```sh
node scripts/client-strings.mjs > /tmp/cubebi-strings.jsonl
node --test tests/tools/client-strings.test.mjs
```

The extractor reads every JavaScript and JSX source in `web/client/src` with the pinned TypeScript parser.
Each JSON line gives the path, location, kind and text. Template substitutions become numbered placeholders.
The inventory includes technical constants, CSS class names and other non-display strings to avoid dropping
text that goes through helper functions. Review candidates in context before translating them.

## Consequences

The browser needs no translation bundle. Extracting the source runs no application code and requires no
user data. A future locale will need stable translation keys, plural handling and a review of fragmented
sentences and runtime-generated labels. Document language and dashboard query time zone are independent.

## Alternatives considered

A runtime message catalogue and right-to-left layouts would add design and testing work for languages
outside the first release. Checking only a particular object name would miss inline labels and templates.
