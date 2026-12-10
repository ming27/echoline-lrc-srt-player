# Contributing to EchoLine Web

Thank you for your interest in contributing to **EchoLine Web**!

## Scope

This repository contains the open-source **EchoLine Web** LRC/SRT subtitle audio player (licensed under **AGPL-3.0**). The native iOS, macOS, and Android apps are maintained separately.

## Local Development

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser.

Before opening a pull request, please verify type-checking and the production build:

```bash
npx tsc --noEmit
npm run build
```

## License Agreement

By submitting a pull request, you agree that your contributions will be licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** as specified in [`LICENSE`](./LICENSE).
