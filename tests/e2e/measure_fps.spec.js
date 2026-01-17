
const fs = require('fs');
const { test, expect } = require('@playwright/test');

test('measure video fps', async ({ page }) => {
  // 1. Navigate to app
  await page.goto('http://localhost:8080');
  
  // 2. Wait for app load
  await page.waitForSelector('#app');
  console.log('App loaded');

  // 3. Click Video Tool icon
  // Assuming it's the monitor icon
  const monitorBtn = page.locator('img[src*="monitor.svg"]');
  await monitorBtn.waitFor();
  await monitorBtn.click();
  console.log('Clicked Video Tool');

  // 4. Wait for Select and select stream
  // The select is inside the tool panel.
  const select = page.locator('.video-stream-tool select');
  await select.waitFor();
  
  // Wait for options to be populated (msg from server)
  await page.waitForFunction(() => {
      const s = document.querySelector('.video-stream-tool select');
      return s && s.options.length > 0;
  });

  // Select "Webcam (Normal)"
  await select.selectOption({ label: "Webcam (Normal)" });
  console.log('Selected stream');

  // 5. Measure FPS
  console.log('Measuring FPS...');
  fs.writeFileSync('fps.txt', 'Starting Measurement\n');
  
  const stats = [];
  for (let i = 0; i < 20; i++) {
    const frameCount = await page.evaluate(() => {
        const v = document.querySelector('video');
        return v ? (v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : v.webkitDecodedFrameCount) : 0;
    });
    const time = Date.now();
    stats.push({ time, frameCount });
    
    if (i > 0) {
        const dt = (stats[i].time - stats[i-1].time) / 1000;
        const df = stats[i].frameCount - stats[i-1].frameCount;
        const fps = df / dt;
        const logLine = `Interval ${i}: ${fps.toFixed(2)} fps (Total: ${frameCount})\n`;
        console.log(logLine.trim());
        fs.appendFileSync('fps.txt', logLine);
    }
    
    await page.waitForTimeout(1000); // 1 sec interval
  }
});
