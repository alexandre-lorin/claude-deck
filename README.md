# Claude Deck

A local Electron workspace for multiple AI web interfaces with isolated sign-in sessions, configurable panes, a shared composer, custom styles, conversation search and a local bridge.

## Start

Requires Node.js and npm. From this directory:

```sh
npm ci
npm start
```

Check the code with `npm run check` and `npm test`. All ordinary automated tests use fixtures and do not send prompts to real accounts.

## Repository

- `src/`: main application, user interface, service adapters and local bridge.
- `scripts/`: CLI bridge and smoke tests.
- `custom-css/`: default style templates.
- `test/`: unit tests.
- `assets/`: generic runtime graphics and the sprite format.
- `legacy-extension-v9/`: previous browser-extension source, not used by Electron.

Sign in to your own authorized accounts directly in the application. This repository does not contain a logged-in profile, conversation history, activation targets, passwords, API keys, session cookies or account-specific data. Manual profile emails are invalid example addresses. The local bridge is restricted to the local user and should not be exposed over a network. Respect each service's rules and usage limits.

The original personalized graphics and private work notes are not part of this source-only release.
