import { expect, type Page } from '@playwright/test'

/** Lists everything drawn past the right edge of the screen, outside the card or dialog that
 * holds it, or cut off (as a long button label is). Runs in the browser. Two things may be wider than their box: the contents of a
 * table that scrolls on its own, and text cut short with an ellipsis. */
function findOverflow(): string[] {
  const problems: string[] = []
  const screenWidth = window.screen.width
  const pageWidth = document.documentElement.scrollWidth
  if (pageWidth > screenWidth) problems.push(`page is ${pageWidth}px wide, screen ${screenWidth}px`)

  const boxSelector = '.mantine-Paper-root, .mantine-Modal-content'
  for (const element of document.body.querySelectorAll('*')) {
    if (!element.checkVisibility({ visibilityProperty: true })) continue
    const scroller = element.closest('.mantine-ScrollArea-root')
    if (scroller && scroller !== element) continue

    // An element's own text can stick out of it, so measure the text as well as the box.
    const own = element.getBoundingClientRect()
    const rects = [own]
    const style = getComputedStyle(element)
    let textCutOff = false
    if (style.textOverflow !== 'ellipsis') {
      for (const node of element.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE) continue
        const range = document.createRange()
        range.selectNodeContents(node)
        const textRects = [...range.getClientRects()]
        rects.push(...textRects)
        textCutOff ||=
          style.overflowX === 'hidden' && textRects.some((rect) => rect.right > own.right + 1)
      }
    }

    const box = element.parentElement?.closest(boxSelector)?.getBoundingClientRect()
    // One pixel of slack for sub-pixel rounding.
    const outside = rects.some(
      (rect) =>
        rect.width > 0 &&
        (rect.right > screenWidth + 1 ||
          (box && (rect.right > box.right + 1 || rect.left < box.left - 1))),
    )
    if (outside || textCutOff) {
      const text = (element.textContent ?? '').trim().slice(0, 40)
      problems.push(`<${element.tagName.toLowerCase()} class="${element.className}"> ${text}`)
    }
  }
  return problems
}

/** Waits for the browser to draw the next frame. */
const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))

/** Fails unless everything fits and stays that way. Retries briefly, because dialogs animate
 * into place. Each try needs several good measurements in a row, so that something flickering
 * between fitting and overflowing can't pass on one lucky moment. */
export async function expectNoOverflow(page: Page): Promise<void> {
  await expect(async () => {
    for (let i = 0; i < 10; i++) {
      expect(await page.evaluate(findOverflow)).toEqual([])
      await nextFrame(page)
    }
  }).toPass({ timeout: 2_000 })
}
