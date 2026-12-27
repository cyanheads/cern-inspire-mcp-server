<div align="center">
  <h1>@cyanheads/cern-inspire-mcp-server</h1>
  <p><b>Search INSPIRE-HEP papers, authors, experiments, HEPData records; get citation metrics and BibTeX via MCP. STDIO or Streamable HTTP.</b>
  <div>10 Tools • 1 Literature Resource Template • 1 Agent Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.5.0-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/cern-inspire-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.6.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/cern-inspire-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/cern-inspire-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.5.0-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/cern-inspire-mcp-server/releases/latest/download/cern-inspire-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22cern-inspire-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fcern-inspire-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://cern-inspire.caseyjhand.com/mcp](https://cern-inspire.caseyjhand.com/mcp)

</div>

---

## Overview

Search INSPIRE-HEP for papers, authors, experiments, institutions, conferences, and HEPData records. Follow a paper to the meeting where it was presented, compute citation summaries and h-indices, export BibTeX or LaTeX, or find the HEPData record that links to the measurements.

### Tools

| Tool | Description |
|:---|:---|
| `cern_inspire_search_literature` | Search papers with INSPIRE query syntax or free text, filtered by document type, subject, and year, with optional facet breakdowns |
| `cern_inspire_get_paper` | Fetch one paper's full record by recid, arXiv ID, DOI, or texkey, with optional full reference lists and HEPData availability |
| `cern_inspire_export_citations` | Export INSPIRE's BibTeX or LaTeX `\bibitem` entries for the papers a query selects |
| `cern_inspire_search_authors` | Find physicist profiles by name, BAI, ORCID, INSPIRE ID, or author recid |
| `cern_inspire_get_citation_summary` | h-index, citation totals, citation buckets, and citations per year for one author or any literature query |
| `cern_inspire_search_experiments` | Find experiments, collaborations, and facilities, with a query that selects their papers |
| `cern_inspire_search_institutions` | Find institutions by name, exact recorded names, or recids, with the `affid:N` query that selects their papers |
| `cern_inspire_search_hepdata` | Find HEPData measurement records by process, observable, energy, or collaboration |
| `cern_inspire_search_conferences` | Find meetings by name, acronym, series, CNUM, recid, subject, country, or opening date and follow their contributions and proceedings |
| `cern_inspire_list_reference` | Decode query syntax, identifier forms, filter values, citation buckets, and HEPData DOIs |

### Resources

| Resource | Description |
|:---|:---|
| `inspire://literature/{recid}` | One literature record as the `cern_inspire_get_paper` dossier in JSON |

The same record is reachable through `cern_inspire_get_paper` for clients that don't surface resources.

### Agent skill

[`cern-inspire-guide`](./skills/cern-inspire-guide/SKILL.md) covers identifier routing, query syntax, and research workflows. Plugin installs, npm, Docker, and the Claude Desktop bundle include it. MCP clients can discover it through `skills/list` or read `skill://cern-inspire-guide/SKILL.md` from `resources/list`.

## Capability reference

### `cern_inspire_search_literature` <sub>tool</sub>

- INSPIRE query syntax or free text, with `sort` (`relevance`, `mostrecent`, `mostcited`), `document_types` and `subjects` (up to 4 values each, all must hold), and `year_from` / `year_to`; positive integer `size` (default 10, clamped to 1,000), paged by `page`
- `include_breakdown: true` fetches counts for the matched set in one parallel request. It covers document types, subjects, earliest-date years, and up to 20 collaborations, arXiv categories and authors per list. A notice reports an unavailable or timed-out breakdown.
- Positive `collaborationsMaxUndercount`, `arxivCategoriesMaxUndercount` and `authorsMaxUndercount` give the maximum shortfall per bucket. Names can be missing or out of order. If the author bound reaches the leading count, the response keeps the bound and omits the ranking. Add `and ac 1->10` only to restrict the search to smaller teams.
- Only the first 10,000 results of a query are reachable: `page × effective size` beyond that fails as `beyond_result_window`; a reversed year range fails as `invalid_year_range`
- Hits carry `recid`, optional `withdrawn` flag, title, first author, date, `subjects`, recorded `languages` and `refereed` status, citation counts, arXiv ID, primary DOI and publication (preferring non-correction entries over errata/addenda/editorial notes and never additional material), and a 300-character abstract snippet; the page also returns `totalCount`, `nextPage`, and `appliedFilters`, and a `notice` flags queries matching over 100,000 records
- An absent `refereed` flag or language list means INSPIRE did not record it. Search, citation summary and export quote exact `doi:` operands while preserving wildcard patterns. These tools and HEPData search quote clause-leading compounds such as `J/psi` when the prefix would act as an operator.

---

### `cern_inspire_get_paper` <sub>tool</sub>

- `paper` takes a recid, arXiv ID (including spaced `arXiv <id>` and `/html/` URLs), DOI (including `10.48550/arXiv.*` DataCite DOIs with arXiv fallback), case-sensitive INSPIRE texkey (with or without `texkey:`, `texkey `, or double quotes), inspirehep.net literature URL, or HEPData `ins<recid>` / hepdata.net `record/ins<recid>` URL; `resolvedAs` names the form that matched, and a miss or unpublished (HTTP 401) record fails as `paper_not_found`. A merged recid returns the surviving record, with `mergedFrom` naming the recid asked for
- `max_authors` (default 25, any nonnegative integer) and `author_offset` (default 0) page through contributors; pass `nextAuthorOffset` to continue. Entries retain recorded `roles` (such as editor); an absent role stays unknown, and thesis supervisors arrive in `supervisors`. Each affiliation has a `name` and, when linked, the institution `recid` for an `affid:N` query. `authorCount` retains INSPIRE's count, falling back to the available contributor-list length
- When a contributor or supervisor has no recorded affiliation name, `rawAffiliations` can supply printed text with email addresses removed. Look up the institution by name before using `affid:N`.
- `languages` and `titleTranslations` preserve the recorded language tags. A second title can be the original or a translation. Pass a publication’s `conferenceRecid` to `cern_inspire_search_conferences`.
- `max_references` (default 0, clamped to 5,000) and `reference_offset` (default 0) opt into the paper's full ordered reference list (`references`, `referenceCount`, `linkedReferenceCount`, `referenceOffset`, `nextReferenceOffset`), including unlinked books, software, reports, and unmatched citations that `referencesQuery` (`citedby:recid:N`) omits
- Dossiers also carry `withdrawn`, INSPIRE public `notes`, `relatedRecords` (linked literature records such as successor/predecessor versions), `publications[].material` and non-publication `doiMaterials` qualifiers, thesis details (`supervisors` whole and `thesis`), and conference/proceedings links (`cnum`, `conferenceRecid`, `parentRecid`)
- `documents` lists public attached-document URLs with recorded filename, description, material, and full-text status; hidden and URL-less entries are omitted. Files are not downloaded. External `urls` remain separate; `citingQuery` and `referencesQuery` (INSPIRE-linked references only) feed `cern_inspire_search_literature`
- `hepdata.status` is `available`, `none`, or `lookup_failed`, with `recordDoi`, `latestVersion`, `tableCount`, and `hepdataUrl` when available; extra HEPData records appear in `hepdata.otherRecords`

---

### `cern_inspire_export_citations` <sub>tool</sub>

- Any literature query (`recid:451647 or arxiv:1207.7214` or `texkey ATLAS:2012yve or texkey Maldacena:1997re` for named papers), with the same `document_types`, `subjects`, `year_from`, `year_to`, and `sort` as search; reversed years fail as `invalid_year_range`
- `format` is `bibtex` (default), `latex-eu`, or `latex-us`; positive integer `size` (default 10, clamped to 100), paged by `page` within the first 10,000 matches (beyond that, `beyond_result_window`). The server retries timeouts, HTTP 502 and HTTP 504 within the call budget before returning `export_too_slow`. A smaller `size` can help on page 1. Keep the same size when retrying later pages to preserve the offset.
- Entries arrive verbatim from INSPIRE under INSPIRE's current `texkey`; `truncated` and `nextPage` signal more results, and `appliedFilters` echoes the selection

---

### `cern_inspire_search_authors` <sub>tool</sub>

- A name or one identifier (BAI, ORCID, INSPIRE ID, author recid); `page` (default 1) and a positive integer `limit` per page (default 5, clamped to 1,000), within the 10,000-result window; `nextPage` continues while `hasMore`
- `matchedAs` is `orcid`, `inspire_id`, `bai`, or `recid` (exact match), or `name` (free-text search returning ranked candidates to choose from)
- Profiles carry `recid`, `bai`, ORCID, positions (with an `institutionRecid` that `affid:N` takes for the institution's papers), advisors, arXiv categories, awards, and a `literatureQuery` selecting the person's papers
- The surname check considers spelling variants and native names (`nativeNames`). `experiments` lists visible memberships in record order, with any dates, `current` flag and experiment recid. The flag can disagree with the dates.

---

### `cern_inspire_get_citation_summary` <sub>tool</sub>

- Exactly one of `author` (BAI, ORCID, INSPIRE ID, or author recid) or `query` (any literature query, such as `affid:902725` for an institution's papers); otherwise `missing_target`, and a name passed as `author` fails as `author_not_identifier`
- Narrow with `document_types`, `subjects`, `year_from`, `year_to`, and `exclude_self_citations`
- Returns h-index, citation totals and averages, and paper counts in the buckets `0`, `1–9`, `10–49`, `50–99`, `100–249`, `250–499`, `500+`, each for all citeable and for published papers
- `citationsByYear` is omitted, with a notice, when `year_from`, `year_to`, or `exclude_self_citations` is set, when INSPIRE does not return it, or for queries matching more than about 150,000 records

---

### `cern_inspire_search_experiments` <sub>tool</sub>

- An experiment, collaboration, accelerator, or facility name (accented Latin free text automatically searches both the accented form and its ASCII fold in one request), an INSPIRE legacy name (`CERN-LHC-CMS`), an experiment recid (digits only), or multiple exact `legacy_name:"NAME"` clauses, `control_number:N` clauses, or bare recids joined with `OR` (up to 1,000 characters; missing entries are reported on a complete first page); `page` (default 1) and a positive integer `limit` per page (default 5, clamped to 1,000), within the 10,000-result window; `nextPage` continues while `hasMore`
- Records carry the accelerator, host institutions, collaboration, lifecycle dates, `ongoing` (omitted when INSPIRE records neither state), INSPIRE's paper count, and a `literatureQuery` for `cern_inspire_search_literature` or `cern_inspire_get_citation_summary`
- `relatedRecords` links phases such as predecessor, successor and parent experiments. Each query selects one phase. Resolve the linked recids and join the queries with `or` to cover more than one.

---

### `cern_inspire_search_institutions` <sub>tool</sub>

- Institution name words (`University of Washington`; accented Latin free text automatically searches both the accented form and its ASCII fold in one request), one or more exact recorded names as `legacy_ICN:"NAME"` (case-sensitive, as recorded in the paper’s `affiliations[].name`), `control_number:N` clauses, or bare institution recids (digits only), joined with `OR` (up to 1,000 characters; missing entries are reported on a complete first page); positive integer `limit` (default 25, clamped to 1,000) and `page`, within the 10,000-result window
- Institution and experiment searches treat slashes and square brackets in plain names as separators (`CNRS/IN2P3`, `NA61/SHINE`). A possible prose colon gets a second search only when the literal query matches nothing. Check `notice` for the query sent.
- Records carry the recorded name, the hierarchy from unit to parent, institution types, cities and country codes, INSPIRE's paper count, parent, successor, and predecessor links, `inactive`, and an `affid:N` `literatureQuery` for `cern_inspire_search_literature` or `cern_inspire_get_citation_summary`; rows stay in INSPIRE's order, and a university's department records and its "(main)" record join with `or`

---

### `cern_inspire_search_hepdata` <sub>tool</sub>

- Free text or INSPIRE syntax over HEPData submissions (`collaborations.value:LHCb`, `literature.control_number:<recid>`); `sort` is `relevance` or `mostrecent`; positive integer `size` (default 10, clamped to 1,000), within the same 10,000-result window
- Records carry `paperRecids`, collaborations, keywords (reactions, observables, centre-of-mass energies), `recordDoi`, `latestVersion`, `tableCount`, and `hepdataUrl` (each record's own hepdata.net page); table values are not returned

---

### `cern_inspire_search_conferences` <sub>tool</sub>

- Supply `query` or a filter. `ICHEP 2024`, `C24-07-17` and `2107617` identify the Prague meeting. Digits alone select a conference recid. Use `series.name:"ICHEP"` to require explicit series membership.
- Combine `subjects` (all must match), `country` (two-letter code) and inclusive `opening_from` / `opening_to` dates (`YYYY-MM-DD`). For upcoming meetings set `opening_from` to today and `sort` to `earliest`. `relevance` is the default. `latest` reverses opening-date order.
- `page` starts at 1. `limit` defaults to 10 and clamps to 1,000 within the 10,000-result window. Follow `literatureQuery` for contributions and pass `proceedingsRecids` individually to `cern_inspire_get_paper`. `numberOfContributions` is the meeting’s stored count.

---

### `cern_inspire_list_reference` <sub>tool</sub>

- `topic`: `search_syntax`, `identifiers`, `document_types`, `subjects`, `citation_buckets`, or `hepdata`
- Static `term` / `meaning` / `example` entries; no upstream call

---

### `inspire://literature/{recid}` <sub>resource</sub>

- The `cern_inspire_get_paper` dossier as `application/json`, with the first 25 contributors, their recorded roles and affiliations, paper languages and translated titles when available, every thesis supervisor and the thesis details, `withdrawn` status, public `notes`, `relatedRecords`, publication/DOI `material` qualifiers, and public attached-document links
- Takes a recid only; use the tool for arXiv IDs, DOIs, texkeys, reference lists, or further contributor pages. A merged recid serves the surviving record, with `mergedFrom`

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

INSPIRE-specific:

- Paces requests to 12 per 5 s, under INSPIRE's limit of 15, with a cooldown after a 429; a call that can't start in time fails as `pacer_shed` with a `retryAfter`
- 55 s budget per tool call, including queue wait and up to 2 retries
- Requests use field projections that exclude author and supervisor email fields and conference contacts. Printed affiliations can contain embedded addresses, which the server removes before returning them.
- Forgiving inputs: paper identifiers accept `arXiv:` / `arXiv ` / `doi:` / `texkey:` / `texkey ` prefixes, version suffixes, Unicode dashes in old-style arXiv IDs, and arxiv.org (`/abs/`, `/pdf/`, `/html/`), doi.org, or inspirehep.net URLs; author identifiers accept an orcid.org URL and Unicode dashes in ORCIDs and INSPIRE IDs; query tools normalize curly double quotes to ASCII `"` outside straight quotes and regexes; literature queries drop arXiv version suffixes (`arxiv:1207.7214v2` → `arxiv:1207.7214`). The literature tools resolve explicit arXiv, DOI, and texkey operands in `refersto:` and `citedby:` and follow merged `recid:N` clauses. Notices identify the rewrites
- Check notices for redirects from merged author, institution and experiment IDs, `affid:N` in literature queries, and `literature.control_number:N` in HEPData search. Keep the surviving ID with its collection.

Agent-friendly output:

- Positive integer result budgets above the ceiling succeed with a notice stating requested and effective values: 1,000 for literature, author, experiment, institution, conference, and HEPData searches; 100 for citation export; 5,000 for paper `max_references`. Defaults stay unchanged; zero, negative, and fractional budgets fail (except `max_authors` and `max_references`, which accept `0`). Paging and the 10,000-result window use the effective size
- Chainable identifiers: hits carry `recid`, author profiles, experiments, institutions, and conferences with a CNUM can supply `literatureQuery`, and `cern_inspire_get_paper` returns `citingQuery` and `referencesQuery`
- Query echo and paging state: `totalCount`, `truncated` / `shown` / `cap`, `nextPage`, `appliedFilters`, and `effectiveQuery`, plus a `notice` with next-step text on empty, capped, or suspiciously broad results
- Discriminated fields: `hepdata.status`, `resolvedAs`, `matchedAs`, and `target.kind` let callers branch on data; typed failure reasons (`paper_not_found`, `author_not_found`, `beyond_result_window`, `inspire_rate_limited`) each carry a recovery hint
- No fabrication: a field INSPIRE leaves out stays absent and prints as "Not available" or "not recorded"
- Titles and abstracts as text: publisher HTML, JATS, and MathML become plain text (`σ_γ`, `^{23}Na(n,γ)`), with LaTeX left as published and citation export entries verbatim

## Data and licensing

- INSPIRE-HEP metadata is mostly CC0 under INSPIRE's [terms of use](https://inspirehep.net/help/knowledge-base/terms-of-use/); credit INSPIRE when you reuse it.
- HEPData records are CC0; cite the HEPData record DOI (`recordDoi`) when you reuse the data.
- This is an independent project, not affiliated with or endorsed by INSPIRE-HEP, HEPData, or CERN.

## Known limitations

- **No HEPData table values.** hepdata.net's bot challenge refuses the server's User-Agent, so the server never calls it. `cern_inspire_get_paper` and `cern_inspire_search_hepdata` return the record DOI and the hepdata.net page where the values are read.
- **Malformed INSPIRE syntax mostly doesn't fail.** Literature search, citation summaries, citation export, and HEPData search reject empty recognized field clauses (`a:`, `a: not`, or `a:""`, including whitespace-only quoted values) as `invalid_query`; give each field a value (`a Witten`). Otherwise an unparsed operator widens or empties the match; zero hits or a very large `totalCount` usually means a syntax slip (`cern_inspire_list_reference` topic `search_syntax`).
- **Selection checks cost an extra request.** Literature search verifies filtered selections and later pages; export verifies filtered first pages and all later pages (unfiltered first pages up to the 100-entry ceiling use a single `size + 1` probe, i.e. `size=101` at 100, with no count lookup). This prevents INSPIRE's reference fallback from bypassing filters or repeating exhausted results. A required verification failure fails the call; unfiltered first pages up to the 1,000-entry search ceiling need no count request
- **10,000-result window.** Only the first 10,000 results of a query are reachable; narrow the query to reach the rest.
- **Shared request queue.** All callers of one server process share one queue under INSPIRE's 15 requests per 5 s per address, so a burst can delay or shed other calls with a retryable rate-limit error.

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http cern-inspire-mcp-server https://cern-inspire.caseyjhand.com/mcp
```

Every caller of the hosted instance shares one INSPIRE request budget of 12 request starts per 5 seconds. For sustained use, run your own instance:

```sh
claude mcp add cern-inspire-mcp-server -- npx -y @cyanheads/cern-inspire-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "cern-inspire-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/cern-inspire-mcp-server"]
    }
  }
}
```

No API key is needed. For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

The server has no settings of its own: INSPIRE needs no key, and the request pacing is fixed in code. These framework variables cover most deployments.

| Variable | Description | Default |
|:---|:---|:---|
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. `.env.example` and the Docker image set `stateless`. | `auto` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `notice`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency, sent to the server's author. Never includes argument values, results, or error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the full list of framework overrides.

### Usage reports

Usage reports (telemetry) are **off by default**. Nothing is sent unless you set `MCP_USAGE_REPORTING=true`, and `DO_NOT_TRACK` is respected: any value other than `0`, `false`, `no`, or `off` keeps reports off.

When on, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown: tool-call counts, failure types, latency, the server and runtime versions, OS, and CPU architecture. It identifies the install only by a keyed hash of a random ID and never includes argument values, results, error messages, environment values, or hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.5.0](https://bun.sh/) or higher (or Node.js v24+). INSPIRE-HEP's API is public and keyless.

```sh
git clone https://github.com/cyanheads/cern-inspire-mcp-server.git
cd cern-inspire-mcp-server && bun install
cp .env.example .env
# Optional: change transport, logging, or session settings in .env
```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/cern-inspire-mcp-server:latest
```

The image defaults to HTTP transport, stateless sessions, and logs at `/var/log/cern-inspire-mcp-server`. For an MCP client using stdio, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/cern-inspire-mcp-server:latest"]`. Build locally with `docker build -t cern-inspire-mcp-server .`; add `--build-arg OTEL_ENABLED=false` to omit the OpenTelemetry peers.

## Project structure

| Directory | Purpose |
|:---|:---|
| `src/index.ts` | `createApp()` entry point: registers tools and resource, sets server instructions, starts and disposes the INSPIRE service. |
| `src/mcp-server/tools` | Tool definitions (`*.tool.ts`) and shared input schemas (`inputs.ts`). |
| `src/mcp-server/resources` | The literature record resource. |
| `src/services/inspire` | INSPIRE service: pacer, per-call budget, retries, identifier routing, normalization, controlled vocabularies. |
| `src/services/http` | Bounded fetch: per-attempt timeout and response byte ceiling. |
| `src/utils` | Escaping for upstream text in tool output and error messages (`render.ts`). |
| `skills/` | Published `cern-inspire-guide` for agents calling the server. |
| `tests/` | Vitest suites with INSPIRE response fixtures. |
| `docs/design.md` | Tool surface, verified INSPIRE behavior, design decisions, and the deferred HEPData-direct tools. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Every INSPIRE request goes through `InspireService`, with the call opened by `beginCall(ctx)`; handlers never `fetch` directly
- Register new tools and resources in the barrels at `src/mcp-server/tools/definitions/index.ts` and `src/mcp-server/resources/definitions/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.
