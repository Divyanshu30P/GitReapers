import { expect, test } from '@playwright/test';

test.describe('FormSaathi End-to-End (Chromium)', () => {
  test('loads local ONNX AI offline with zero external requests, converts PNG->JPEG <=50KB, fills, handles conditional fields, and undoes cleanly', async ({
    page,
  }) => {
    const externalRequests: string[] = [];
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (
        !url.startsWith('http://127.0.0.1') &&
        !url.startsWith('http://localhost') &&
        !url.startsWith('blob:') &&
        !url.startsWith('data:')
      ) {
        externalRequests.push(url);
        return route.abort();
      }
      return route.continue();
    });

    await page.goto('/');

    // Wait for local Web Worker MiniLM model to report ready
    await page.getByRole('button', { name: 'Try fictional profile' }).click();
    await expect(page.getByText('Local AI ready')).toBeVisible({ timeout: 45000 });

    // Scan Scholarship practice form
    await page.getByRole('button', { name: 'Scan Form' }).click();
    await expect(page.getByText(/Fill approved/i)).toBeVisible({ timeout: 25000 });
    await expect(page.getByText('Local AI ready')).toBeVisible();

    // Verify PNG -> JPEG conversion under 50 KB occurred in browser Canvas
    const photoLine = page.getByText(/B\s*→\s*[\d,]+\s*B\s*\(image\/jpeg\)/).first();
    await expect(photoLine).toBeVisible();
    const photoText = await photoLine.innerText();
    const matchBytes = /→\s*([\d,]+)\s*B\s*\(image\/jpeg\)/.exec(photoText);
    expect(matchBytes).not.toBeNull();
    const jpegBytes = Number(matchBytes![1]!.replace(/,/g, ''));
    expect(jpegBytes).toBeGreaterThan(0);
    expect(jpegBytes).toBeLessThanOrEqual(50_000);

    // Explicitly approve Passport Photograph and Resume PDF (documents require separate confirmation)
    const approveCheckboxes = page.getByLabel('Approve fill');
    const count = await approveCheckboxes.count();
    for (let i = 0; i < count; i += 1) {
      const cb = approveCheckboxes.nth(i);
      const disabled = await cb.isDisabled();
      if (!disabled && !(await cb.isChecked())) {
        // Check if this card is a document card (Photo or Resume)
        const cardText = await cb.locator('xpath=ancestor::div[contains(@class,"rounded-lg")][1]').innerText();
        if (cardText.includes('documents.photo') || cardText.includes('documents.resume')) {
          await cb.check();
        }
      }
    }

    // Fill approved fields
    await page.getByRole('button', { name: /Fill approved/i }).click();
    await expect(page.getByText(/Review complete/i)).toBeVisible();

    // Verify DOM fields actually received transformed values & attached files
    await expect(page.locator('input[name="applicant_name"]')).toHaveValue('Asha Rao');
    await expect(page.locator('input[name="birth_date"]')).toHaveValue('2003-04-09');
    await expect(page.locator('select[name="curr_state"]')).toHaveValue('MH');
    const attachedFiles = await page.locator('input[name="photo_file"]').evaluate((el: HTMLInputElement) => el.files?.length ?? 0);
    expect(attachedFiles).toBe(1);

    // Toggle conditional field and verify MutationObserver rescans without losing existing values
    await page.getByRole('button', { name: /Show conditional fields/i }).click();
    await expect(page.locator('input[name="exam_city"]')).toBeVisible();
    await expect(page.getByText('customFacts.preferred_exam_city')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('input[name="applicant_name"]')).toHaveValue('Asha Rao');

    // Undo batch restores non-file inputs
    await page.getByRole('button', { name: /Undo batch/i }).click();
    await expect(page.locator('input[name="applicant_name"]')).toHaveValue('');

    // Verify zero external network requests occurred
    expect(externalRequests).toEqual([]);
  });

  test('persists encrypted private vault across page reload, rejects wrong passphrase, and blocks hostile HTML scripts', async ({
    page,
  }) => {
    await page.goto('/');

    // Create private vault
    await page.getByRole('button', { name: 'Create private profile' }).click();
    await page.getByLabel('Passphrase', { exact: true }).fill('hackathon-secret-2026');
    await page.getByLabel('Confirm Passphrase').fill('hackathon-secret-2026');
    await page.getByRole('button', { name: 'Create Encrypted Vault' }).click();

    await expect(page.getByText('Private Encrypted Vault').first()).toBeVisible();
    await page.locator('input[name="person.fullName"]').fill('Kavita Joshi');
    await page.getByRole('button', { name: 'Save Profile' }).click();
    await expect(page.getByText(/encrypted and saved/i)).toBeVisible();

    // Reload page -> vault must be locked and require passphrase
    await page.reload();
    await page.getByRole('button', { name: 'Unlock private profile' }).click();
    await page.getByLabel('Passphrase', { exact: true }).fill('wrong-pass');
    await page.getByRole('button', { name: 'Unlock Vault' }).click();
    await expect(page.getByRole('alert')).toContainText(/Incorrect passphrase/i);

    await page.getByLabel('Passphrase', { exact: true }).fill('hackathon-secret-2026');
    await page.getByRole('button', { name: 'Unlock Vault' }).click();
    await page.getByRole('button', { name: 'Profile', exact: true }).click();
    await expect(page.locator('input[name="person.fullName"]')).toHaveValue('Kavita Joshi');

    // Test hostile HTML import in Form Lab
    await page.getByRole('button', { name: 'Form Lab' }).click();
    await page.getByRole('tab', { name: /HTML Import Lab/i }).click();
    await page.getByRole('button', { name: /Parse & Preview Safely/i }).click();
    await expect(page.getByText(/Local Inert Preview/i).first()).toBeVisible();
    const xssFlag = await page.evaluate(() => (window as unknown as { __xssExecuted?: boolean }).__xssExecuted);
    expect(xssFlag).toBeUndefined();
  });
});
