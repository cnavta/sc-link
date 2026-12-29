# Key Learnings — sprint-2-c04742

## LEARN-001 — Check peer ranges before pinning "latest"
- **Statement:** npm `latest` can be outside the peer ranges of the tools around it; TypeScript 7 is outside ts-jest 29 and typescript-eslint 8.
- **Kind:** technical
- **Derived from:** OBS-001
- **Applies when:** choosing or bumping TypeScript, Jest, ESLint or any tool with peer dependencies.
- **Does not apply when:** the dependency has no peers.
- **Recommended action:** run `npm view <tool> peerDependencies` for each tool before pinning; record the limit in architecture.yaml `runtime.toolchain`.
- **Confidence:** high
- **Tags:** dependencies, typescript, toolchain
- **Supersedes:** none

## LEARN-002 — sc-link is CommonJS; ESM-only packages need a Jest smoke test first
- **Statement:** Jest's CommonJS runtime cannot `require` ESM-only packages, even though Node 22 can.
- **Kind:** technical
- **Derived from:** OBS-002
- **Applies when:** adding any dependency (check `"type": "module"` and `exports` for a `require` entry).
- **Does not apply when:** the package ships a CommonJS entry.
- **Recommended action:** add a one-line import test under `src/__tests__/` before using the package.
- **Confidence:** high
- **Tags:** jest, esm, dependencies
- **Supersedes:** none

## LEARN-003 — Type tests need a negative control
- **Statement:** with `isolatedModules: true`, ts-jest transpiles without type-checking, so type tests pass vacuously.
- **Kind:** process
- **Derived from:** OBS-003
- **Applies when:** writing `satisfies` / `@ts-expect-error` tests, or changing tsconfig or ts-jest options.
- **Does not apply when:** none.
- **Recommended action:** keep `isolatedModules` off, keep an `@ts-expect-error` assertion in type tests, and run `npm run typecheck` in validation.
- **Confidence:** high
- **Tags:** testing, typescript, ts-jest
- **Supersedes:** none
