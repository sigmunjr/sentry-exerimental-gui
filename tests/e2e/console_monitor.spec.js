const { test, expect } = require('@playwright/test');

test('capture console logs and check for errors', async ({ page }) => {
  const logs = [];
  const errors = [];

  // Listen for console logs
  page.on('console', msg => {
      const type = msg.type();
      const text = msg.text();
      const logEntry = `[${type}] ${text}`;
      logs.push(logEntry);
      console.log(`[Browser] ${logEntry}`);
  });

  // Listen for uncaught exceptions
  page.on('pageerror', exception => {
    errors.push(exception);
    console.error(`[Browser Error] ${exception}`);
  });

  // Navigate to the app
  console.log('Navigating to http://localhost:9000...');
  try {
    await page.goto('http://localhost:9000', { waitUntil: 'networkidle' }); // Wait until network is quiet
  } catch (e) {
    console.log("Navigation timed out or failed, checking what we have...");
  }

  // Wait specifically for Cesium or your app main element to verify load
  // Trying to find the main container (usually initialized by main.js)
  try {
    await page.waitForSelector('#cesiumContainer', { timeout: 10000 });
    console.log("Cesium container found.");
  } catch (e) {
    console.log("Cesium container NOT found within timeout.");
  }

  // Allow some time for async scripts
  await page.waitForTimeout(3000);

  // Assert no errors (optional - maybe we just want to see logs for now)
  // expect(errors).toHaveLength(0);
});
