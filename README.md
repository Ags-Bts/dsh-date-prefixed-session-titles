# Date-prefixed English keyword titles

Writes compact session titles such as `1115 | PDF` or `1115 | Git`.

## Behavior

- The four-digit prefix (`MMDD`) comes from the session's own creation
  timestamp in the local time zone, not from the time a title was generated.
- The title body is one English keyword generated from the first eligible human
  message. A proper noun or product name may use up to two words, for example
  `Kimi Code` or `Ghost Downloader`; output is Title Case.
- The keyword is requested through DSH's existing `session-title` service and
  its single auxiliary model request. This plugin replaces the built-in
  first-prompt provider, so the request count does not increase.
- The resulting title is trimmed to 16 display columns (about 8 CJK characters
  or 16 Latin characters) so it fits the default 280px sidebar without an
  ellipsis.
- Manual renames (`source.kind === "user"`) are left untouched.
- Automatic fallback titles and old automatic titles on already-live sessions
  receive the date prefix, but are not converted to keywords; only the provider
  path generates keywords.
- For automatic titles, forked or resumed sessions get the prefix of their own
  creation date; an inherited automatic prefix is replaced rather than
  duplicated. A fork of a manually renamed title keeps that manual title
  unchanged.

## Configuration

No configuration is required. `TITLE_COLUMNS` and `KEYWORD_MAX_WORDS` in
`title.js` set the width budget and the keyword word budget.

## Notes

- The correction is durable because it is written as a normal `session/title`
  event, so it survives replay, resume, paging, and search.
- Use the bundle switch in **Plugins** to turn this plugin off. Its patch also
  disables the built-in first-prompt provider, so toggling only this plugin row
  would leave the profile without an automatic title provider; the bundle
  switch restores the built-in provider and its default length settings.
- Titles already written to a session log stay as they are after disabling.
- Loading the plugin also adds date prefixes to automatic titles of sessions
  that are already live. It does not rewrite stored sessions until they load.

## Install from GitHub / plugin market

Version 2.1.0 supports DSH 0.3.0-rc.2. The 2.0.0 entry remains in the market
index for DSH 0.2.2-rc.5.

This repository is also a DSH plugin market index source. In DSH, enable
**Custom plugin indexes** under **Experimental plugins**, open **Discover**, and
add this index URL:

`https://raw.githubusercontent.com/Ags-Bts/dsh-date-prefixed-session-titles/main/market-index.json`

The entry then installs the pinned Git commit through the normal market flow.
For direct installation, **Plugins → Add plugin** accepts the same Git
repository as a pinned `git+https://github.com/Ags-Bts/dsh-date-prefixed-session-titles.git#<commit>`
spec.

Maintainers: commit plugin changes first, then run `pnpm run build:market` and
commit the regenerated `market-index.json` so the index points at the commit
that contains the changes.
