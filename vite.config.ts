import { defineConfig } from "vite-plus";

// New files run in isolation. Check the test and its helpers for shared state before adding it.
export const FAST_UNIT_TESTS = [
  "tests/core.pace.test.ts",
  "tests/core.redact.test.ts",
  "tests/core.selection.test.ts",
  "tests/core.usage-ranges.test.ts",
  "tests/core.windows.test.ts",
  "tests/gui.limits-model.test.ts",
  "tests/gui.settings-model.test.ts",
  "tests/gui.surfaces-model.test.ts",
  "tests/gui.usage-model.test.ts",
  "tests/lib.accounting-format.test.ts",
  "tests/lib.home-dir-display.test.ts",
  "tests/lib.maintainer-announcements.test.ts",
  "tests/lib.map-with-concurrency.test.ts",
  "tests/lib.opencode-runtime-paths.test.ts",
  "tests/lib.provider-availability.test.ts",
  "tests/lib.provider-metadata.test.ts",
  "tests/lib.provider-model-matching.test.ts",
  "tests/lib.quota-report-message.test.ts",
  "tests/providers.contract.test.ts",
  "tests/refresh-modelsdev-pricing-script.test.ts",
  "tests/rune.side-width.test.ts",
  "tests/settings.search.test.ts",
  "tests/tui.display.test.ts",
  "tests/tui.studio.test.ts",
  "tests/tui.surface-editor.test.ts",
  "tests/upstream-plugin-identity.test.ts",
  "tests/upstream-plugin-issues.test.ts",
  "tests/upstream-plugin-registry.test.ts",
  "tests/upstream-plugin-review.test.ts",
  "tests/upstream-plugin-specs.test.ts",
  "tests/view.quick-look.test.ts",
  "tests/view.row-facts.test.ts",
  "tests/view.surfaces.test.ts",
  "tests/view.usage.test.ts",
];

export default defineConfig({
  // Tests import src/**/*.tsx and stub React.createElement, so their JSX compiles the classic way.
  oxc: { jsx: { runtime: "classic" } },
  fmt: {
    printWidth: 100,
    sortImports: { newlinesBetween: false, partitionByNewline: true },
    sortPackageJson: false,
    ignorePatterns: [
      "pnpm-lock.yaml",
      ".github/scripts/upstream-plugins/**",
      "src/data/modelsdev-pricing.min.json",
      "**/*.md",
    ],
  },
  lint: {
    ignorePatterns: ["dist/**", ".github/scripts/upstream-plugins/**"],
    plugins: ["typescript", "unicorn", "oxc", "react"],
    categories: { correctness: "error" },
    rules: {
      "array-callback-return": ["error", { checkForEach: true, allowVoid: true }],
      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-case-declarations": "error",
      "no-cond-assign": ["error", "always"],
      "no-constructor-return": "error",
      "no-fallthrough": "error",
      "no-inner-declarations": "error",
      "no-label-var": "error",
      "no-redeclare": "error",
      "no-return-assign": ["error", "always"],
      "no-self-compare": "error",
      "oxc/misrefactored-assign-op": "error",
      "typescript/no-empty-interface": "error",
      // The TUI is Solid, not React: only the JSX check that applies to any JSX stays on.
      "react/jsx-no-comment-textnodes": "error",
      "react/globals": "off",
      "react/immutability": "off",
      "react/jsx-key": "off",
      "react/purity": "off",
    },
    overrides: [
      {
        files: ["tests/**/*.test.ts"],
        rules: {
          "no-restricted-properties": [
            "error",
            { property: "only", message: "Run the full test suite." },
            { property: "skip", message: "Use skipIf or runIf for platform-specific tests." },
          ],
        },
      },
      { files: ["src/lib/display-sanitize.ts"], rules: { "no-control-regex": "off" } },
    ],
  },
  // `.github/hooks/pre-commit` runs this on staged files and stages the fixes.
  staged: {
    "*.{js,cjs,mjs,jsx,ts,tsx,json,jsonc,css}": "vp check --fix --no-error-on-unmatched-pattern",
  },
  test: {
    environment: "node",
    setupFiles: ["tests/setup.ts"],
    // Tests that run git, build, or open SQLite take 7-11 s on the Windows CI runner and on a
    // busy machine, past Vitest's 5 s default. A test that really hangs still fails.
    testTimeout: 30_000,
    projects: [
      { extends: true, test: { name: "fast", isolate: false, include: FAST_UNIT_TESTS } },
      {
        extends: true,
        test: {
          name: "isolated",
          isolate: true,
          include: ["tests/**/*.test.ts"],
          exclude: FAST_UNIT_TESTS,
        },
      },
    ],
  },
});
