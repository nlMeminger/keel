# Contributing to Keel

## Before you start

- **Found a bug or have an idea?** [Open an issue](https://github.com/nlMeminger/keel/issues). Never include real account data, tokens or keys.
- **Want to change code?** For anything larger than a small fix, comment on the issue first, so that you don't build something that won't be merged.

## Contributor agreement

Outside code can be merged only after its author agrees to the [Contributor License Agreement](CLA.md). You keep the copyright to your work, and the agreement lets the maintainer also offer Keel under other terms later. To agree, post the comment at the end of that file on your pull request. You only need to do this once.

## Making a change

1. Fork the repository and create a branch from `main`, named `feat/<slug>`, `fix/<slug>` or `chore/<slug>`.
2. Set up the app as described in the [README](README.md#run-it).
3. Make the change together with its tests. [CLAUDE.md](CLAUDE.md) has the full code style, testing and security rules, and they apply to people as well as to AI tools. In particular, every route that writes data needs a test showing that another user cannot use it.
4. If the change alters the design, update [SPEC.md](SPEC.md) or [API_SPEC.md](API_SPEC.md) too.
5. Run [the checks](README.md#tests-and-checks).
6. Open a pull request against `main` that says what changed and why, and how you tested it.

## Using AI tools

You may use AI tools. Say so in the pull request if one wrote a substantial part of it. You are responsible for what you submit, so read and test it first.
