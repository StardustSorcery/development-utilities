# Changelog

## [1.1.0](https://github.com/StardustSorcery/development-utilities/compare/ts-tsconfig-v1.0.0...ts-tsconfig-v1.1.0) (2026-12-26)


### Features

* **tsconfig:** add ${configDir} defaults and build presets ([#42](https://github.com/StardustSorcery/development-utilities/issues/42)) ([bafe9cb](https://github.com/StardustSorcery/development-utilities/commit/bafe9cb9a145cda0a0652b0919172d2d553f3f40))

## [1.0.0](https://github.com/StardustSorcery/development-utilities/compare/ts-tsconfig-v0.3.0...ts-tsconfig-v1.0.0) (2026-12-15)


### ⚠ BREAKING CHANGES

* **typescript:** `@stardustsorcery/lib-trpc`, `@stardustsorcery/nestjs-lib-appcore`, `@stardustsorcery/nestjs-lib-appcore-rest`, and `@stardustsorcery/nestjs-lib-appcore-trpc` now declare upstream `@stardustsorcery/*` runtime packages as `peerDependencies` (`^1.0.0`) instead of `dependencies`.

### Features

* **typescript:** migrate internal runtime dependencies to peerDependencies ([#20](https://github.com/StardustSorcery/development-utilities/issues/20)) ([9bd9891](https://github.com/StardustSorcery/development-utilities/commit/9bd98914c04a8c14b305266111b5032b58c64a48))

## [0.3.0](https://github.com/StardustSorcery/development-utilities/compare/ts-tsconfig-v0.2.0...ts-tsconfig-v0.3.0) (2026-12-15)


### Features

* **typescript:** add core web packages, NestJS adapters, and Vitest config ([#9](https://github.com/StardustSorcery/development-utilities/issues/9)) ([149ca3e](https://github.com/StardustSorcery/development-utilities/commit/149ca3ecf192a3257f5cedacf9893ff1480d70fe))

## [0.2.0](https://github.com/StardustSorcery/development-utilities/compare/ts-tsconfig-v0.1.0...ts-tsconfig-v0.2.0) (2026-12-05)


### Features

* **typescript:** split react and vite-react presets ([#4](https://github.com/StardustSorcery/development-utilities/issues/4)) ([fe6cf4e](https://github.com/StardustSorcery/development-utilities/commit/fe6cf4e0ecfd4c69b1a2723c32e103944ad317a1))


### Bug Fixes

* **tsconfig:** add node types to nestjs preset ([#3](https://github.com/StardustSorcery/development-utilities/issues/3)) ([5605a2c](https://github.com/StardustSorcery/development-utilities/commit/5605a2ca374f7b422e780a0850cc949eb342adbb))
