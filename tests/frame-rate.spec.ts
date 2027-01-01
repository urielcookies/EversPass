import { expect, getFile, test } from './site';

test('the frames per second of the video decide which slow motion is smooth, and the export follows', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/video-editor');
  await page.getByRole('button', { name: /^Make a video/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Landscape' }).click();
  await page.locator('.video-layout input[type="file"]').first().setInputFiles(getFile('fast-clip.mp4'));
  const clip = page.locator('[aria-label^="fast-clip.mp4,"]:not([data-leaving])').first();
  await expect(clip).toBeVisible();

  const openSettings = async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    return page.getByRole('region', { name: 'Frames per second' });
  };
  const openSpeed = async () => {
    await page.getByRole('button', { name: 'Find a tool' }).click();
    await page.getByRole('textbox', { name: 'Find a tool' }).fill('speed');
    await page.keyboard.press('Enter');
  };

  // Filmed at 120, which is more than a video gets by itself
  const rates = await openSettings();
  await expect(rates.getByRole('button', { name: 'Automatic (60)' })).toHaveAttribute('aria-pressed', 'true');
  await expect(rates.getByText('Your clips were filmed at: 120.')).toBeVisible();
  await rates.getByRole('button', { name: '24', exact: true }).click();
  await expect(rates.getByRole('button', { name: '24', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');

  await clip.click();
  await openSpeed();
  const smooth = page.getByRole('button', { name: '0.2x smooth slow motion' }).locator('visible=true').first();
  await expect(smooth).toBeVisible();
  await smooth.click();

  await page.getByRole('navigation', { name: 'Editing tools' }).getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const more = dialog.getByRole('button', { name: 'More options' });
  const choices = dialog.getByRole('group', { name: 'Frames per second' });
  await expect(more.or(choices).first()).toBeVisible();
  if (await more.isVisible()) {
    await more.click();
  }
  await expect(choices.getByRole('button', { name: '24', exact: true })).toHaveAttribute('aria-pressed', 'true');
});
