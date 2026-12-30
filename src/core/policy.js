import { slugify } from './util.js';

/**
 * Generates anti-noise `.patchship.json` configuration and a ready-to-commit
 * GitHub Actions workflow (`.github/workflows/patchship.yml`) so API providers
 * and consumer teams control review ownership, grouping, and confidence gates.
 */

export function generatePatchshipConfig(campaign, options = {}) {
  const threshold = typeof options.confidenceThreshold === 'number'
    ? options.confidenceThreshold
    : 0.9;
  const codeowner = options.codeowner || '@platform-team';

  return {
    $schema: 'https://patchship.dev/schema/v1.json',
    version: 1,
    campaign: slugify(campaign?.name || 'api-migration'),
    mode: 'deterministic-first',
    safety: {
      isolateWorkspace: true,
      neverModifyTests: true,
      requireIdempotentPatch: true,
      confidenceThreshold: threshold,
      autoMergeWhenGreen: Boolean(options.autoMergeWhenGreen),
    },
    noiseControl: {
      groupMigrations: true,
      skipUnreachableRepos: true,
      ignorePaths: ['node_modules/**', 'dist/**', 'build/**', 'coverage/**', '**/*.lock'],
      reviewers: [codeowner],
    },
    llmFallback: {
      enabled: false,
      provider: 'none',
      note: 'Enable only with your own API key if deterministic rules leave failing tests.',
    },
  };
}

export function generateGithubActionWorkflow(campaign) {
  const slug = slugify(campaign?.name || 'api-migration');
  return `name: PatchShip API Migration Check (${slug})

on:
  pull_request:
    paths:
      - 'openapi*.json'
      - 'specs/**/*.json'
  workflow_dispatch:

permissions:
  contents: read
  pull-requests: write

jobs:
  verify-migrations:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4
        with:
          fetch-depth: 2

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '22'

      - name: Detect breaking OpenAPI changes
        run: |
          node src/cli.js diff specs/v1.openapi.json specs/v2.openapi.json --json > patchship-diff.json
          cat patchship-diff.json

      - name: Run PatchShip verification (isolated sandbox)
        run: |
          node src/cli.js migrate . \\
            --old specs/v1.openapi.json \\
            --new specs/v2.openapi.json

      - name: Upload unified patch artifact
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: patchship-migration-bundle
          path: |
            patchship-diff.json
            data/prs/*.patch
            data/prs/*.pr.md
`;
}
