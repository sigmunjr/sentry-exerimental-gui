# How to run E2E Tests

These tests are isolated to avoid adding dependencies to the main project. 
To run them, you must first install the isolated dependencies.

## Setup (First time only)
```bash
cd tests/e2e
npm install
npx playwright install chromium
```

## Running Tests
Run this from the project root or any folder (paths are handled).

```bash
# From project root:
cd tests/e2e && npx playwright test
```

This will:
1. Start the Vite dev server (if not already running).
2. Launch a headless browser.
3. specific tests will output browser console logs to your terminal.
