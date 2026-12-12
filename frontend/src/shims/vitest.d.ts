// Minimal ambient types for the vitest functions the rulebook tests use.
//
// `frontend/` deliberately has no test dependency: its package.json is the
// browser bundle's dependency list and adding a runner there would ship a test
// tool into the app's install. The tests are run with `npx vitest run …`, which
// provides the implementation, while `tsc --noEmit` (part of `npm run build`)
// type-checks the suite from this declaration. It covers exactly the surface
// `src/reglamento.test.ts` calls; if eslint-style strictness is ever needed,
// install vitest as a devDependency and delete this file.
declare module "vitest" {
  export type TestHandler = () => void | Promise<void>;

  export interface Assertions {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toContain(expected: unknown): void;
    toThrow(expected?: unknown): void;
    toHaveLength(expected: number): void;
    toBeGreaterThan(expected: number): void;
    toBeGreaterThanOrEqual(expected: number): void;
    toBeDefined(): void;
    toBeNull(): void;
    readonly not: Assertions;
  }

  export function describe(name: string, body: () => void): void;
  export function it(name: string, body: TestHandler): void;
  export function beforeEach(body: TestHandler): void;
  export function afterEach(body: TestHandler): void;
  export function test(name: string, body: TestHandler): void;
  export function expect(actual: unknown): Assertions;
}
