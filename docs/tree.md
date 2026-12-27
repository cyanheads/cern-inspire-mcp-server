# cern-inspire-mcp-server - Directory Structure

Generated on: 2026-12-27 18:26:21

```text
cern-inspire-mcp-server/
├── .claude-plugin/
│   └── plugin.json
├── .codex-plugin/
│   ├── mcp.json
│   └── plugin.json
├── .github/
│   ├── ISSUE_TEMPLATE/
│   │   ├── bug_report.yml
│   │   ├── config.yml
│   │   └── feature_request.yml
│   ├── workflows/
│   │   └── codeql.yml
│   ├── CODE_OF_CONDUCT.md
│   ├── CONTRIBUTING.md
│   ├── FUNDING.yml
│   └── SECURITY.md
├── .vscode/
│   ├── extensions.json
│   └── settings.json
├── changelog/
│   ├── 0.1.x/
│   ├── 0.2.x/
│   ├── 0.3.x/
│   ├── 0.4.x/
│   ├── 0.5.x/
│   └── template.md
├── docs/
│   └── design.md
├── framework-skills/
│   ├── add-app-tool/
│   │   └── SKILL.md
│   ├── add-prompt/
│   │   └── SKILL.md
│   ├── add-resource/
│   │   └── SKILL.md
│   ├── add-service/
│   │   └── SKILL.md
│   ├── add-skill/
│   │   └── SKILL.md
│   ├── add-test/
│   │   └── SKILL.md
│   ├── add-tool/
│   │   └── SKILL.md
│   ├── api-auth/
│   │   └── SKILL.md
│   ├── api-canvas/
│   │   └── SKILL.md
│   ├── api-config/
│   │   └── SKILL.md
│   ├── api-context/
│   │   └── SKILL.md
│   ├── api-errors/
│   │   └── SKILL.md
│   ├── api-linter/
│   │   └── SKILL.md
│   ├── api-mirror/
│   │   └── SKILL.md
│   ├── api-services/
│   │   ├── references/
│   │   │   ├── graph.md
│   │   │   ├── llm.md
│   │   │   └── speech.md
│   │   └── SKILL.md
│   ├── api-telemetry/
│   │   └── SKILL.md
│   ├── api-testing/
│   │   └── SKILL.md
│   ├── api-utils/
│   │   ├── references/
│   │   │   ├── formatting.md
│   │   │   ├── parsing.md
│   │   │   └── security.md
│   │   └── SKILL.md
│   ├── api-workers/
│   │   └── SKILL.md
│   ├── code-simplifier/
│   │   └── SKILL.md
│   ├── design-mcp-server/
│   │   └── SKILL.md
│   ├── field-test/
│   │   └── SKILL.md
│   ├── git-wrapup/
│   │   └── SKILL.md
│   ├── maintenance/
│   │   └── SKILL.md
│   ├── orchestrations/
│   │   ├── workflows/
│   │   │   ├── field-test-fix.md
│   │   │   ├── fix-wrapup-release.md
│   │   │   ├── greenfield-build.md
│   │   │   └── maintenance-release.md
│   │   └── SKILL.md
│   ├── polish-docs-meta/
│   │   ├── references/
│   │   │   ├── agent-protocol.md
│   │   │   ├── package-meta.md
│   │   │   ├── readme.md
│   │   │   └── server-json.md
│   │   └── SKILL.md
│   ├── release-and-publish/
│   │   └── SKILL.md
│   ├── release-pr-review/
│   │   └── SKILL.md
│   ├── report-issue-framework/
│   │   └── SKILL.md
│   ├── report-issue-local/
│   │   └── SKILL.md
│   ├── security-pass/
│   │   └── SKILL.md
│   ├── setup/
│   │   └── SKILL.md
│   ├── techniques/
│   │   ├── references/
│   │   │   └── outline-on-overflow.md
│   │   └── SKILL.md
│   └── tool-defs-analysis/
│       └── SKILL.md
├── scripts/
│   ├── build-changelog.ts
│   ├── build.ts
│   ├── check-dependency-specifiers.ts
│   ├── check-docs-sync.ts
│   ├── check-framework-antipatterns.ts
│   ├── check-skill-versions.ts
│   ├── check-skills-sync.ts
│   ├── clean-mcpb.ts
│   ├── clean.ts
│   ├── devcheck.ts
│   ├── install-otel.ts
│   ├── lint-mcp.ts
│   ├── lint-packaging.ts
│   ├── list-skills.ts
│   ├── release-github.ts
│   └── tree.ts
├── skills/
│   └── cern-inspire-guide/
│       └── SKILL.md
├── src/
│   ├── mcp-server/
│   │   ├── resources/
│   │   │   └── definitions/
│   │   │       ├── index.ts
│   │   │       └── inspire-literature.resource.ts
│   │   └── tools/
│   │       ├── definitions/
│   │       │   ├── export-citations.tool.ts
│   │       │   ├── get-citation-summary.tool.ts
│   │       │   ├── get-paper.tool.ts
│   │       │   ├── index.ts
│   │       │   ├── list-reference.tool.ts
│   │       │   ├── search-authors.tool.ts
│   │       │   ├── search-conferences.tool.ts
│   │       │   ├── search-experiments.tool.ts
│   │       │   ├── search-hepdata.tool.ts
│   │       │   ├── search-institutions.tool.ts
│   │       │   └── search-literature.tool.ts
│   │       ├── inputs.ts
│   │       ├── prepare-literature-query.ts
│   │       └── quote-query-terms.ts
│   ├── services/
│   │   ├── http/
│   │   │   └── fetch-bounded.ts
│   │   └── inspire/
│   │       ├── conferences.ts
│   │       ├── identifiers.ts
│   │       ├── inspire-service.ts
│   │       ├── literature-query-clauses.ts
│   │       ├── markup-to-text.ts
│   │       ├── merge-selectors.ts
│   │       ├── normalize.ts
│   │       ├── query-tokens.ts
│   │       ├── types.ts
│   │       └── vocabulary.ts
│   ├── utils/
│   │   └── render.ts
│   └── index.ts
├── tests/
│   ├── fixtures/
│   │   ├── active-service.ts
│   │   ├── failure-suite.ts
│   │   ├── inspire-authors.ts
│   │   ├── inspire-documents.ts
│   │   ├── inspire-markup.ts
│   │   ├── inspire-upstream.ts
│   │   ├── measure-growth.ts
│   │   ├── recid-presence.ts
│   │   ├── service-harness.ts
│   │   └── tool-result.ts
│   ├── resources/
│   │   └── inspire-literature.resource.test.ts
│   ├── scripts/
│   │   └── clean-mcpb.test.ts
│   ├── services/
│   │   ├── conferences.test.ts
│   │   ├── dossier-metadata.test.ts
│   │   ├── fetch-bounded.test.ts
│   │   ├── inspire-service-lifecycle.test.ts
│   │   ├── inspire-service-transport.test.ts
│   │   └── inspire-service.test.ts
│   ├── shared/
│   │   ├── identifiers.test.ts
│   │   ├── inputs.test.ts
│   │   ├── markup-to-text.test.ts
│   │   ├── query-fields.test.ts
│   │   └── render.test.ts
│   └── tools/
│       ├── export-citations.tool.test.ts
│       ├── get-citation-summary.tool.test.ts
│       ├── get-paper.tool.test.ts
│       ├── list-reference.tool.test.ts
│       ├── literature-query-preparation.tool.test.ts
│       ├── merged-recids.tool.test.ts
│       ├── query-selection.tool.test.ts
│       ├── search-authors.tool.test.ts
│       ├── search-conferences.tool.test.ts
│       ├── search-experiments.tool.test.ts
│       ├── search-hepdata.tool.test.ts
│       ├── search-institutions.tool.test.ts
│       └── search-literature.tool.test.ts
├── .dockerignore
├── .env.example
├── .gitattributes
├── .gitignore
├── .mcpbignore
├── AGENTS.md
├── biome.json
├── bun.lock
├── bunfig.toml
├── CHANGELOG.md
├── CITATION.cff
├── CLAUDE.md
├── devcheck.config.json
├── Dockerfile
├── LICENSE
├── manifest.json
├── mcp.json
├── package.json
├── plugin.json
├── README.md
├── server.json
├── tsconfig.build.json
├── tsconfig.json
├── tsconfig.scripts.json
└── vitest.config.ts
```

_Note: This tree excludes files and directories matched by .gitignore and default patterns._
