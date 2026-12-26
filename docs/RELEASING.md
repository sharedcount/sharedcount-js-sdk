# Releasing sharedcount-sdk

Merging [publish.yml](../.github/workflows/publish.yml) does not publish anything. Only a published GitHub Release or a manual run starts this workflow. Eligible published, non-prerelease GitHub Releases stage the package. The owner reviews it on npm and approves publication with 2FA.

## One-time setup after npm account recovery

### 1. Protect the GitHub environment and release refs

**Complete all four protections before registering the npm trusted publisher.** npm will trust the workflow's OpenID Connect (OIDC) identity for the `npm` environment. Anyone who can change the workflow on an eligible ref could change its checks or publishing commands. These protections limit who can make those changes and who can approve a deployment.

In `sharedcount/sharedcount-js-sdk`, open **Settings → Environments → New environment** and create `npm`.

1. Add the owner as a **required reviewer**. If the owner also initiates releases and is the only reviewer, allow self-review.
2. Under **Deployment branches and tags**, choose **Selected branches and tags**. Allow only release tags, for example `*.*.*` for `2.0.0` and `v2.0.0`. To enable manual runs, also allow the `master` branch. GitHub evaluates the dispatch branch for manual deployments.
3. Under **Settings → Rules → Rulesets**, create two separate active tag rulesets covering the same release tags as in step 2. Bypass permissions apply to the entire ruleset.
   - In the first ruleset, restrict tag creation and allow only release maintainers to bypass it.
   - In the second ruleset, prevent tag updates and deletions and leave the bypass list empty.
4. Protect `master` with a branch rule or ruleset. Require pull request review and passing CI before merging, and block force pushes and deletions.

### 2. Register the npm trusted publisher

**Wait until you can complete the first successful publish within 2 days.** A new trusted publisher configuration expires if neither a staged nor a direct publish succeeds within that window. Prepare the release and check CI before starting the clock.

Sign in to [npmjs.com](https://www.npmjs.com/) with the owner account that maintains `sharedcount-sdk`, with 2FA enabled. Open **sharedcount-sdk → Settings → Trusted Publisher → GitHub Actions** and save these values.

| Field | Value |
| --- | --- |
| Organization or user | `sharedcount` |
| Repository | `sharedcount-js-sdk` |
| Workflow filename | `publish.yml` |
| Environment name | `npm` |
| Allowed actions | Leave the recommended default, `npm stage publish` only |

Enter only the filename, including the extension. Keep `npm stage publish` enabled. Enable direct publishing only if required. Leave the independent `npm dist-tag` permission off. Do not create an automation token or add an npm secret to GitHub.

## What the workflow verifies

For both triggers, the guard requires the tag to resolve to `GITHUB_SHA` and the commit to be on `master`. npm provenance uses the event's `GITHUB_SHA` and `GITHUB_REF` even when checkout selects another commit. A GitHub Release identifies the tagged commit, so it can target an older commit on `master`. A manual run identifies the tip of `master` at dispatch time.

The guard also checks the package name, version and repository. The test matrix installs dependencies, runs checks and tests, packs the package, and installs and loads it in a clean directory on Node 18, 20, 22 and 24.

Only the `npm` deployment job has OIDC access. After approval it checks out the verified commit, sets up Node 24 and upgrades the npm CLI to `11.21.2` if the installed version is below `11.15.0`. It stages or publishes with `--ignore-scripts` and skips project dependency installation, tests and package lifecycle scripts.

## Release 2.0.0

1. Confirm the version in [package.json](../package.json) and the entry in [CHANGELOG.md](../CHANGELOG.md) agree. Check that CI is green on the intended `master` commit and that it includes the release workflow.
2. In GitHub, open **Releases → Draft a new release**. Choose tag `2.0.0` targeting `master` (`v2.0.0` also works). Add the release notes, leave prerelease unchecked and select **Publish release**. Pushing a tag alone does not start the workflow.
3. Watch **Actions → Publish to npm**. After the guard and test matrix pass, review the tagged commit and its workflow before approving the `npm` deployment. The publish job runs `npm stage publish --ignore-scripts`.
4. On npmjs.com, open the **Staged Packages** tab. Review the source commit, version and package contents for `sharedcount-sdk@2.0.0`. Approve with 2FA to make it public. A successful staging run alone leaves the package unpublished.
5. Verify that [sharedcount-sdk on npm](https://www.npmjs.com/package/sharedcount-sdk) shows **2.0.0** and its provenance links to the expected GitHub source. npm generates provenance automatically for trusted publishing from this public repository.

After the first successful trusted publish, go to the package's **Settings → Publishing access** and select **Require two-factor authentication and disallow tokens** (recommended).

## Manual alternative

**The tag must point at the current `master` commit** and match its package version. For an older commit on `master`, publish via a GitHub Release on that tag.

In **Actions → Publish to npm → Run workflow**, select branch `master`. Enter an existing `tag` such as `2.0.0` or `v2.0.0` and type exactly `publish` in `confirm` for either mode.

- **stage** (default) follows the same review, 2FA approval and verification steps as a GitHub Release.
- **publish** runs `npm publish --ignore-scripts` directly after the checks and GitHub environment approval. This makes the version public immediately if npm allows direct publishing. Skip staged review and verify the public version and provenance.

Use one release path per version. Check for an existing stage or public version before retrying.

## Troubleshooting

- **ENEEDAUTH** usually indicates a repository, workflow filename or environment mismatch, missing `id-token: write` on the publish job, or a self-hosted runner. Check the settings above, the first-publish deadline and the exact `repository.url` in `package.json`. Recreate an expired configuration when ready. Use GitHub-hosted runners only.
- **Direct publish rejected** can mean the trusted publisher allows only staging. Use `stage` or explicitly enable `npm publish` in the package's trusted publisher settings.
- **Deployment blocked** means the environment may need reviewer approval or a rule allowing the release tag or manual `master` branch.
- **Unrecognized staging command** requires checking the CLI version in the job log. Trusted publishing needs Node 22.14.0 or later and npm 11.5.1 or later. Staging requires npm 11.15.0 or later.
