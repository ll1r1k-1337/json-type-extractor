# Publishing to npm

The repository publishes `json-type-extractor` from
`.github/workflows/publish.yml` whenever a stable GitHub Release is published.
The workflow tests, builds, inspects, and publishes the exact release commit.

## Release contract

- The GitHub Release tag must be `v<package.json version>`, for example
  `v0.2.0` for package version `0.2.0`.
- The workflow intentionally rejects GitHub prereleases. npm prerelease dist
  tags are not configured yet. A prerelease version in `package.json` is also
  rejected even if the GitHub Release is accidentally marked as stable.
- The package version must not already exist in npm; published npm versions are
  immutable.
- The release tag must point to a commit contained in `main`.
- Release jobs run on a GitHub-hosted runner with Node.js 24 and npm 11.18.0.
- Releases use the GitHub Environment named `npm`.

## First publication

Trusted Publishing can only be configured after the package exists in npm. The
first release therefore uses a short-lived bootstrap secret:

1. Enable two-factor authentication on the npm account that will own the
   package.
2. In GitHub repository settings, enable release immutability. Also create a
   tag ruleset for `v*` that restricts creation, updates, and deletions; only
   the maintainers who publish releases should be allowed to bypass it.
3. Create a GitHub Environment named `npm`. Restrict deployments to tags
   matching `v*`; optionally add required reviewers if releases should require
   a separate approval.
4. Create a granular npm access token with the shortest practical expiration.
   Set **Packages and scopes** to **Read and write**, select **All Packages**
   because the package does not exist yet, and enable **Bypass 2FA** for the
   publish automation.
5. Add the token to the `npm` GitHub Environment as an Actions secret named
   `NPM_TOKEN`.
6. Confirm that `package.json` and both version fields in `package-lock.json`
   contain the intended first version.
7. Publish a GitHub Release whose tag is that version prefixed with `v`.

The workflow publishes with `--access public --provenance`. It will fail before
publishing if tests, the build, archive inspection, registry-version checks, or
the release guards fail. It publishes the exact `.tgz` archive that was
inspected.

## Move to Trusted Publishing after the first release

Once the package exists on npm, configure a GitHub Actions Trusted Publisher in
the package settings with these exact values:

| Setting | Value |
| --- | --- |
| Organization or user | `ll1r1k-1337` |
| Repository | `json-type-extractor` |
| Workflow filename | `publish.yml` |
| Environment | `npm` |
| Allowed action | `npm publish` |

Alternatively, with npm 11.18.0 or newer and npm account 2FA enabled, first run
`npm login` locally to create an interactive authenticated session, then run:

```bash
npm trust github json-type-extractor \
  --file publish.yml \
  --repo ll1r1k-1337/json-type-extractor \
  --environment npm \
  --allow-publish
```

Do not authenticate `npm trust` with the bootstrap token: a granular token with
**Bypass 2FA** cannot call the trusted-publisher management endpoints.

After configuring the trusted publisher, publish one release and confirm in the
npm package page that it used Trusted Publishing and has provenance. Then:

1. Delete the `NPM_TOKEN` secret from the GitHub `npm` Environment.
2. Revoke the bootstrap granular token in npm; deleting the GitHub secret alone
   does not revoke it.
3. In the npm package publishing-access settings, enable **Require two-factor
   authentication and disallow tokens**.

The workflow itself does not need to change: npm detects the GitHub OIDC
identity first and only falls back to `NODE_AUTH_TOKEN` during bootstrap. OIDC
publication automatically adds npm provenance for a public package published
from a public repository.

## Publish a later version

1. Update both package manifests without creating a local tag:

   ```bash
   npm version <major|minor|patch> --no-git-tag-version
   ```

2. Commit and push `package.json` and `package-lock.json`.
3. Create and publish a GitHub Release for `v<new version>` at that commit.
4. Confirm the `Publish to npm` workflow completed successfully.

The workflow serializes all package releases and refuses to move npm's `latest`
tag to the same or an older stable version.

## Troubleshooting

- `Release tag ... must match package version ...`: update the manifests or
  recreate the release with the matching tag.
- `ENEEDAUTH` on the first publish: verify the `NPM_TOKEN` Environment secret,
  its **All Packages** read/write permission, and its 2FA bypass.
- `ENEEDAUTH` after migration: verify the npm Trusted Publisher owner,
  repository, workflow filename, and `npm` Environment. The filename must be
  exactly `publish.yml`.
- `EPUBLISHCONFLICT`: the version already exists in npm; bump the version and
  publish a new release.

References: [npm Trusted Publishing](https://docs.npmjs.com/trusted-publishers/),
[npm trust CLI](https://docs.npmjs.com/cli/v11/commands/npm-trust/), and
[npm provenance](https://docs.npmjs.com/generating-provenance-statements/).
GitHub also documents [immutable releases](https://docs.github.com/en/code-security/how-tos/secure-your-supply-chain/establish-provenance-and-integrity/prevent-release-changes)
and [tag rulesets](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets).
