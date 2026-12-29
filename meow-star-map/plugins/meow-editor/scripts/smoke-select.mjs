import assert from 'node:assert/strict'

// Helpers for the plugin's custom Listbox Select and body-portaled dialogs.
// Existing release scripts used native selectOption and .me-root-scoped text;
// Listbox triggers are role="combobox" and dialogs now live in .me-portal-root.

export async function pickOption(trigger, value) {
  const page = trigger.page()
  // The portaled listbox intentionally shares the trigger's accessible name.
  trigger = trigger.and(page.getByRole('combobox'))
  if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click()
  try {
    await page.waitForFunction(el => el.getAttribute('aria-expanded') === 'true', await trigger.elementHandle(), { timeout: 4000 })
  } catch {
    await trigger.click()
    await page.waitForFunction(el => el.getAttribute('aria-expanded') === 'true', await trigger.elementHandle(), { timeout: 4000 })
  }
  const controls = await trigger.getAttribute('aria-controls')
  const listbox = page.locator(controls ? `[role="listbox"][id="${controls}"]` : '.me-portal-root [role="listbox"]').first()
  await listbox.waitFor({ state: 'visible', timeout: 4000 })
  const escaped = String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const option = listbox.locator(`[role="option"][data-value="${escaped}"]`)
  const count = await option.count()
  assert.equal(count, 1, `Listbox 中应唯一存在 data-value=${JSON.stringify(value)} 的选项，实际 ${count} 个`)
  await option.click()
  await listbox.waitFor({ state: 'detached', timeout: 4000 })
}

// Click exact text inside the topmost non-inert open dialog first (confirm,
// settings, preview modals all portal to .me-portal-root), then fall back to the
// plugin root for inline controls.
export function makeAction(page, root = page.locator('.me-root')) {
  return async function action(text) {
    const dialogs = page.locator('[role="dialog"]:not([inert])').filter({ visible: true })
    const count = await dialogs.count()
    for (let i = count - 1; i >= 0; i--) {
      const hits = dialogs.nth(i).getByText(text, { exact: true })
      const n = await hits.count()
      for (let j = 0; j < n; j++) {
        const target = hits.nth(j)
        if (await target.isVisible()) {
          await target.click()
          return
        }
      }
    }
    await root.getByText(text, { exact: true }).first().click()
  }
}
