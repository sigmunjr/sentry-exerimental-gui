---
description: Run E2E tests to verify console output and app loading
---

1. Install dependencies (if not done):
   ```bash
   cd tests/e2e && npm install && npx playwright install chromium
   ```

2. Run the console monitor test:
   ```bash
   cd tests/e2e && npx playwright test
   ```
   
   Look at the output for `[Browser] ...` lines to see what happened in the app.
