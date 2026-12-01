import { obsidianPlugin } from 'obsidian-plugin-dev-kit/eslint';

export default [
  ...obsidianPlugin({
    rootDir: import.meta.dirname,
    ignores: [
      // Build output of the e2e runs.
      '.e2e/**',
      // The prompt eval: a Node script, typechecked by tsconfig.evals.json like e2e/ by tsconfig.e2e.json.
      'evals/**',
      '.eval/**',
      // The GitHub Pages site and its assembled copy: a static web page, not plugin code. Its build scripts are Node.
      'site/**',
      '_site/**',
      'playwright-report/**',
      'test-results/**',
    ],
  }),
];
