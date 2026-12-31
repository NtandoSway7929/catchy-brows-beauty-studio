# CBBS Git-history secret-pattern scan

**Review date:** 29 December 2026  
**Repository:** `NtandoSway7929/catchy-brows-beauty-studio`  
**Latest reviewed Phase 2 branch head before this report:** `72076cf4472e17b3f9c4b899f335c6a103ba316a`  
**Status:** **NO CONFIRMED LIVE CREDENTIAL FOUND IN THE SCANNED REACHABLE COMMIT HISTORY**

This is a read-only, pattern-based review of GitHub commit diffs. It is not a formal penetration test, GitHub Advanced Security/GitHub secret-scanning certification, complete binary-object scan, or guarantee that no credential has ever been exposed.

## 1. Scope

The repository currently exposed ten branch heads. The review enumerated their reachable commit histories and scanned the additions in the commit diffs.

| Ref | Commits in branch history | Unique commits not already in the Phase 2 branch |
|---|---:|---:|
| `reconcile/phase-2-on-current-main-20261223` | 507 | 507 |
| `main` | 25 | 0 (all are ancestors of the Phase 2 branch) |
| `docs/discovery-architecture-plan` | 32 | 31 |
| `docs/project-foundation` | 3 | 2 |
| `feat/phase-2-database-foundation` | 107 | 90 |
| `fix/remove-purple-hero-background` | 25 | 1 |
| `fix/remove-purple-hero-gradient` | 20 | 3 |
| `fix/remove-purple-section-backgrounds` | 20 | 1 |
| `revert/cbbs-last-two-merges` | 21 | 1 |
| `gh-pages` | 1 | 1 (separate history; no common ancestor with the Phase 2 branch) |

After de-duplicating commits shared across refs, **635 distinct commit SHAs** were reachable from the ten current branch heads. The scanner retrieved 637 commit diffs across the branch-specific passes; two commits were encountered through more than one branch path. All 637 retrievals completed without a fetch error.

The current `main` history is included as an ancestor of the Phase 2 branch. The independent one-commit `gh-pages` history was scanned separately.

## 2. Detection rules

Added lines in each retrieved commit diff were checked for high-confidence credential and private-key formats, including:

- Supabase secret keys (`sb_secret_`) and JWT-shaped bearer credentials;
- GitHub personal access tokens (`ghp_`, `github_pat_` and related prefixes);
- AWS access-key identifiers (`AKIA`);
- Google API keys (`AIza`);
- Stripe secret/restricted keys (`sk_` / `rk_`);
- Slack tokens (`xox`);
- SendGrid keys (`SG.`);
- Brevo API-key-shaped values (`xkeysib-`);
- PEM private-key headers;
- long hard-coded bearer credentials;
- PostgreSQL connection URLs containing embedded passwords; and
- long quoted literal assignments to API-key, client-secret, access-token, refresh-token and password fields.

These rules are useful indicators, not exhaustive secret detection. Provider-specific formats and custom secrets that do not resemble the checked patterns may not be detected.

## 3. Findings

### 3.1 No confirmed production credential

No high-confidence match was confirmed as a live production credential in the scanned reachable history.

There were no confirmed Supabase secret keys, GitHub personal access tokens, AWS keys, Google API keys, Stripe secrets, Slack tokens, SendGrid keys, PEM private keys, hard-coded long bearer credentials or credential-bearing PostgreSQL connection URLs in the reviewed commit additions.

### 3.2 Brevo-shaped value — synthetic test fixture

The scanner found the Brevo-shaped string in:

`supabase/functions/cbbs-notification-dispatch/brevo_test.ts`

Manual inspection confirmed that the test configures the value:

`xkeysib-test-key-that-is-not-real`

The test asserts that the adapter sends this exact fixture value in the expected API header. It is explicitly a fake test value, not a live Brevo key. Later references to that value in documentation describe the same test fixture.

### 3.3 Session and password assignments — test-only fixtures

Generic credential-assignment rules identified literal strings assigned to `access_token`, `refresh_token` and `password` in historical session-broker commits.

Manual inspection of the matching commit file patches confirmed:
- the literal values were in `workers/cbbs-session-broker/test/session-broker.test.ts`;
- they were used in mocked Supabase sign-in/refresh responses and test request bodies;
- the affected commits include tests for refresh serialisation, rate limiting, MFA throttling, TOTP and owner-status routing; and
- for the relevant commit that also changed `src/index.ts`, the matching literal assignments were in the test file, not in the production Worker source file.

These are test credentials and simulated session-token values, not production user sessions or deployed provider credentials. Their presence is documented rather than treated as evidence of a live exposure.

## 4. Result

| Measure | Result |
|---|---:|
| Distinct reachable commit SHAs scanned | **635** |
| Commit diff retrievals completed | 637 |
| Commit diff retrieval errors | 0 |
| Current branch refs included | 10 |
| Confirmed live credential exposures | **0** |
| Brevo-shaped matches | Synthetic test fixture only |
| Generic credential-assignment matches | Session/password test fixtures only |
| Production secret rotation or repository rewrite performed | 0 |

No credential was deleted, rotated, revoked or rewritten as part of this review. No branch, tag, GitHub setting or deployed resource was changed.

## 5. Important limitations

1. **Reachable refs only:** the review covers commits reachable from the ten branch heads enumerated on 29 December 2026. It cannot examine deleted branches, unreachable Git objects or commits no longer referenced by a current ref.
2. **Tags:** tag enumeration could not be verified through the available GitHub read interface. Do not treat this report as certification that every tag object was inspected.
3. **Diff additions:** detection was performed on additions in each commit diff. GitHub may omit binary file content from a textual diff; binary content was not decoded and scanned.
4. **Pattern coverage:** only the listed/common credential formats and generic assignment rules were checked. Custom token formats, encrypted secrets, credentials split across lines, and values encoded or obfuscated in application-specific ways may be missed.
5. **Native GitHub scanning:** the connected read interface did not expose GitHub secret-scanning alert configuration or alert results. This report does not claim that GitHub Secret Protection, push protection or historical secret scanning is enabled.
6. **Exposure response:** absence of a match in this scan does not prove that a credential was never exposed through another channel. If a provider later confirms a real credential was committed, rotate/revoke it at the provider first, then assess history remediation and the time window of exposure.

Before production approval, a dedicated full Git-history scan using a maintained secret-scanning engine (for example, Gitleaks or TruffleHog) should still be run in a controlled environment with all available refs and tags fetched. It should produce a reviewed report without copying actual secret values into issues, logs or documentation.

## 6. Release decision

**Result:** No confirmed live credential exposure was identified in the 635 distinct commits reachable from the ten current repository branches reviewed on 29 December 2026. The observed credential-shaped matches were manually classified as synthetic test fixtures.

This closes the repository's current-branch, reachable-history pattern-scan task, subject to the scope limitations above. It does not replace a dedicated secret-scanning engine, historical scan of deleted/unreachable refs, binary-object inspection, POPIA approval, provider contract verification or production security acceptance.

No production deployment or merge is authorised by this report.
