import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const stylesheet = await readFile(new URL('../src/renderer/styles.css', import.meta.url), 'utf8');
const browser = await chromium.launch({ headless: true });
const capture = process.env.TENDO_INPUT_COLOR_SCREENSHOT === 'true';
if (capture) await mkdir(new URL('../.artifacts/', import.meta.url), { recursive: true });

function luminance(rgb) {
  const channels = rgb.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
  return channels.reduce((sum, channel, index) => {
    const normal = channel / 255;
    const linear = normal <= 0.04045 ? normal / 12.92 : ((normal + 0.055) / 1.055) ** 2.4;
    return sum + linear * [0.2126, 0.7152, 0.0722][index];
  }, 0);
}

try {
  const page = await browser.newPage();
  const failures = [];
  await page.setContent(`<!doctype html><html><body>
    <div class="notification-settings-group">
      <label class="notification-switch-row"><input id="native-checkbox" type="checkbox"></label>
      <div class="reminder-rule"><input id="reminder-number" type="number" value="1"><select id="reminder-unit"><option>days</option></select><input id="reminder-time" type="time" value="09:00"></div>
      <div class="attendance-reminder-row"><input id="attendance-minutes" type="number" value="10"></div>
      <div class="custom-rate-rule"><select id="rate-condition"><option>Below</option></select><input id="rate-percent" type="number" value="75"></div>
    </div>
    <label class="planner-notification-text"><textarea id="planner-notification-text">Bring calculator.</textarea></label>
    <label class="semester-name-field"><input id="semester-name" value="Next semester"></label>
    <div class="pa-rename-field"><input id="pa-rename-test" value="Security exam revision"></div>
  </body></html>`);
  await page.addStyleTag({ content: stylesheet });

  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
    const checkboxScheme = await page.locator('#native-checkbox').evaluate((input) => getComputedStyle(input).colorScheme);
    if (checkboxScheme !== theme) failures.push(`${theme} checkbox controls use ${checkboxScheme} color scheme`);
    for (const id of ['reminder-number', 'reminder-unit', 'reminder-time', 'attendance-minutes', 'rate-condition', 'rate-percent', 'planner-notification-text', 'semester-name', 'pa-rename-test']) {
      const colors = await page.locator(`#${id}`).evaluate((input) => {
        const style = getComputedStyle(input);
        return { background: style.backgroundColor, text: style.color, colorScheme: style.colorScheme };
      });
      const background = luminance(colors.background);
      const text = luminance(colors.text);
      const contrast = (Math.max(background, text) + 0.05) / (Math.min(background, text) + 0.05);
      if (contrast < 4.5) failures.push(`${theme} #${id} text contrast ${contrast.toFixed(2)}: ${JSON.stringify(colors)}`);
      if (theme === 'light' && background >= 0.96) failures.push(`light #${id} still has a near-white fill: ${colors.background}`);
      if (id === 'reminder-time' && colors.colorScheme !== theme) failures.push(`${theme} time-picker controls use ${colors.colorScheme} color scheme`);
    }
    if (capture) await page.screenshot({ path: new URL(`../.artifacts/new-feature-inputs-${theme}.png`, import.meta.url).pathname });
  }
  assert.deepEqual(failures, []);
  console.log('New feature input colors passed in light and dark mode.');
} finally {
  await browser.close();
}
