# Releasing SafariKeePassXC

Releases are fully automated by GitHub Actions. Nothing is built on a maintainer's machine.

> **Unsigned channel.** The Apple Developer Program license for this project is currently
> revoked, so releases are **not** signed with a Developer ID certificate and are **not**
> notarized by Apple. Every artifact published here is ad-hoc signed and installed via
> Homebrew. If the Developer Program license is ever restored, the signed/DMG flow in
> `.github/workflows/release.yml` can be re-enabled by restoring its trigger.

## Continuous integration

[`.github/workflows/ci.yml`](../.github/workflows/ci.yml) runs on every pull request and on pushes
to `main`:

1. checks that `MARKETING_VERSION` (app and extension targets) and `version`
   (`manifest.json`) are identical;
2. validates `manifest.json` and every `_locales/*/messages.json` as JSON;
3. runs the JavaScript test suite;
4. builds the app and runs the Swift unit tests (unsigned, keychain tests skipped).

A red CI run should block merging — enable branch protection on `main` to enforce it.

## Cutting a release

1. Bump the version in **both** places (they must match):
   - `MARKETING_VERSION` in `SafariKeePassXC.xcodeproj/project.pbxproj` (app and extension targets);
   - `version` in `SafariKeePassXC Extension/Resources/manifest.json`.
2. Commit the bump on `main` and push.
3. Tag the commit and push the tag:

   ```bash
   git tag v1.2.5
   git push origin v1.2.5
   ```

4. [`.github/workflows/release-unsigned.yml`](../.github/workflows/release-unsigned.yml) takes over:
   - runs the same checks as CI first and refuses to publish if they fail;
   - refuses to run unless the tag points to a commit on `main`;
   - fails immediately if the tag does not match the versions from step 1;
   - builds the app (Release configuration, `ARCHS=arm64`, no signing) with
     `CODE_SIGNING_ALLOWED=NO`;
   - ad-hoc signs the embedded `.appex` and the app with the hardened runtime enabled. The app
     itself has no entitlements (macOS 26 rejects an app with `keychain-access-groups` at launch
     time); the extension is ad-hoc signed with the
     `SafariKeePassXC Extension.ad-hoc.entitlements` file — sandbox plus the `network-outbound`
     exception for the `/private/tmp` bridge socket — matching the signed build's effective
     entitlements minus the team prefix. It still needs "Allow unsigned extensions" enabled in
     Safari (see the README install instructions);
   - verifies the app with `codesign --verify --deep --strict`;
   - packages `safarikeepassxc-<version>.zip` and writes `safarikeepassxc-<version>.zip.sha256`;
   - publishes a GitHub Release with the zip, the checksum and auto-generated release notes.

5. **Manually bump the Homebrew tap** (`DrRamm/homebrew-tap`): update `version` and `sha256` in
   `Casks/safarikeepassxc.rb` to the new release, then push. The cask file is not updated
   automatically so that an accidental bad release cannot silently move what `brew install --cask
   safarikeepassxc` serves.

The tag and the release are the only source of truth: the zip in a GitHub Release is exactly the
artifact that CI built and ad-hoc signed.

## Required repository secrets

None. The unsigned release flow does not use certificates, provisioning profiles, App Store Connect
API keys or DMGs.

## Verifying a release

Every release is ad-hoc signed and not notarized. You can verify a download yourself:

```bash
# 1. Check the checksum published next to the zip
shasum -a 256 -c safarikeepassxc-<version>.zip.sha256

# 2. Check the signature ("adhoc" is expected)
codesign --verify --deep --strict --verbose=2 /Applications/SafariKeePassXC.app
codesign -d --verbose=4 /Applications/SafariKeePassXC.app
# expect: Signature=adhoc, no Team ID

# 3. Check the app itself (signed apps launch fine; Gatekeeper only refuses the
#    first launch after download — see the README install instructions)
spctl -a -vvv -t exec /Applications/SafariKeePassXC.app
```

After the first launch (macOS may ask you to allow the app):

1. `xattr -dr com.apple.quarantine /Applications/SafariKeePassXC.app` (or System Settings →
   Privacy & Security → Open Anyway) — macOS 15+ no longer lets right-click → Open bypass
   Gatekeeper for unsigned apps;
2. in Safari, enable the extension under Settings → Extensions;
3. in Safari, enable **Allow unsigned extensions** (Settings → Developer, or Develop → Allow unsigned
   extensions, with Touch ID) — without it Safari refuses to register the extension.

The checksum and the ad-hoc signature are the only authenticity evidence; there is no Apple ticket.
If you need a notarized build, restore the Apple Developer Program license and switch back to
`.github/workflows/release.yml`.
