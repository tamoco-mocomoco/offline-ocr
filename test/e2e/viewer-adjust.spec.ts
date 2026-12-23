import { test, expect, type Page } from "@playwright/test";
import sharp from "sharp";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  captureOcrAllInput,
  captureOcrInput,
  countDiffering,
  dragOnCanvas,
  inkBox,
  openViewer,
  readRaw,
  saveForInspection,
  setSlider,
  svgToGrayscalePng,
  type Box,
} from "./helpers/viewer";
import { adjustChannel, adjustmentFactors } from "../../src/viewer/adjust";

/**
 * Viewer brightness & contrast: the adjustment must reach the OCR input (and
 * match the JS math the eraser relies on), wipe out show-through, keep eraser
 * fills matched to the background, and persist across PDF pages.
 */

const HERE = dirname(fileURLToPath(import.meta.url));
const FONT = 'font-family="Hiragino Sans, sans-serif"';

async function openAdjust(page: Page): Promise<void> {
  await page.click("#btn-adjust");
  await expect(page.locator("#adjust-tools")).toBeVisible();
}

async function ocrText(page: Page, png: Buffer): Promise<string> {
  const harness = await page.context().newPage();
  try {
    await harness.goto("/test/e2e/harness/index.html");
    await harness.waitForFunction(() => window.__ocr !== undefined);
    await harness.evaluate(() => window.__ocr.whenReady());
    return await harness.evaluate(
      async (bytes) => (await window.__ocr.run(bytes)).text,
      Array.from(png),
    );
  } finally {
    await harness.close();
  }
}

/** Brightest channel value in the image — the paper on a page with dark text. */
function brightest(raw: { data: Buffer }): number {
  let max = 0;
  for (const v of raw.data) if (v > max) max = v;
  return max;
}

function pixel(raw: { data: Buffer; width: number; channels: number }, x: number, y: number): number {
  return raw.data[(y * raw.width + x) * raw.channels];
}

test.describe("viewer brightness & contrast", () => {
  test("the canvas filter reaches the OCR input and matches adjustChannel", async ({ page }) => {
    const W = 400;
    const H = 200;
    const LEVELS = [20, 80, 128, 180, 240];
    const bands = LEVELS.map(
      (v, i) => `<rect x="${i * 80}" y="0" width="80" height="${H}" fill="rgb(${v},${v},${v})"/>`,
    ).join("");
    await openViewer(
      page,
      await svgToGrayscalePng(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">${bands}</svg>`),
    );
    await openAdjust(page);
    let nth = 0;
    for (const adj of [
      { brightness: 30, contrast: 50 },
      { brightness: -40, contrast: -30 },
      { brightness: 0, contrast: 100 },
    ]) {
      await setSlider(page, "#adjust-brightness", adj.brightness);
      await setSlider(page, "#adjust-contrast", adj.contrast);
      const { raw } = await captureOcrAllInput(page, nth++, W, H);
      const f = adjustmentFactors(adj);
      for (const [i, v] of LEVELS.entries()) {
        const got = pixel(raw, i * 80 + 40, H / 2);
        expect(
          Math.abs(got - adjustChannel(v, f)),
          `level ${v} with ${JSON.stringify(adj)}: got ${got}, expected ${adjustChannel(v, f)}`,
        ).toBeLessThanOrEqual(2);
      }
    }
  });

  test("raising brightness and contrast wipes out show-through", async ({ page }, testInfo) => {
    const W = 900;
    const H = 260;
    const LINE1 = "薄くなったコピーの文字を読む";
    const LINE2 = "請求金額 12,345円 (税込)";
    // Mirrored, faint text from "the back of the page" behind the real text.
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
      <rect width="100%" height="100%" fill="#f4f1ea"/>
      <g transform="translate(${W},0) scale(-1,1)" opacity="0.35">
        <text x="60" y="140" font-size="52" ${FONT} fill="#333">裏から透けている別のページの文字です</text>
        <text x="60" y="220" font-size="52" ${FONT} fill="#333">うらうつり ウラウツリ 裏写り</text>
      </g>
      <text x="40" y="100" font-size="44" ${FONT} fill="#555">${LINE1}</text>
      <text x="40" y="190" font-size="44" ${FONT} fill="#555">${LINE2}</text>
    </svg>`;
    await openViewer(page, await sharp(Buffer.from(svg)).png().toBuffer());

    const before = await captureOcrAllInput(page, 0, W, H);
    const norm = (t: string) => t.split("\n").map((l) => l.replace(/\s/g, ""));
    const [l1, l2] = norm(LINE1 + "\n" + LINE2);
    // The fixture really does make OCR read the show-through as a line of its
    // own, wedged between the two real lines.
    const beforeLines = norm(await ocrText(page, before.png));
    expect(beforeLines[0]).toBe(l1);
    expect(beforeLines[1], beforeLines.join(" / ")).not.toBe(l2);

    await openAdjust(page);
    await setSlider(page, "#adjust-brightness", 30);
    await setSlider(page, "#adjust-contrast", 50);
    const after = await captureOcrAllInput(page, 1, W, H);
    await saveForInspection(after.png, testInfo, "show-through-adjusted");
    // The two real lines now come out back to back. (A white page through the
    // viewer's edge padding can also produce a short trailing line such as
    // "0.00" with or without any adjustment — not what this test is about.)
    const afterLines = norm(await ocrText(page, after.png));
    expect(afterLines.slice(0, 2), afterLines.join(" / ")).toEqual([l1, l2]);
  });

  test("eraser fills stay matched to the background as the adjustment changes", async ({ page }) => {
    const W = 800;
    const H = 400;
    const BG = 128;
    const png = await svgToGrayscalePng(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
      <rect width="100%" height="100%" fill="rgb(${BG},${BG},${BG})"/>
      <text x="100" y="140" font-size="64" ${FONT} fill="#000">残しておく行</text>
      <text x="100" y="310" font-size="64" ${FONT} fill="#000">消してしまう行</text>
    </svg>`);
    const fixture = await readRaw(png);
    const bottom = inkBox(fixture, { x0: 0, y0: H / 2, x1: W, y1: H }, 64) as Box;
    expect(bottom).not.toBeNull();

    await openViewer(page, png);
    await openAdjust(page);
    const first = { brightness: 40, contrast: 0 };
    await setSlider(page, "#adjust-brightness", first.brightness);
    await page.keyboard.press("Escape"); // leaving the mode keeps the adjustment

    // Erase while adjusted: the fill must match the adjusted background.
    await page.click("#btn-erase");
    await page.click('.eraser-size[data-size="l"]');
    const points: Array<[number, number]> = [];
    for (let y = bottom.y0 - 10, right = true; y <= bottom.y1 + 10; y += 20, right = !right) {
      points.push([right ? bottom.x0 - 20 : bottom.x1 + 20, y], [right ? bottom.x1 + 20 : bottom.x0 - 20, y]);
    }
    await dragOnCanvas(page, points);
    let expected = adjustChannel(BG, adjustmentFactors(first));
    let raw = (await captureOcrAllInput(page, 0, W, H)).raw;
    expect(countDiffering(raw, bottom, expected, 2)).toBe(0);

    // Change the adjustment afterwards: the fill follows it.
    const second = { brightness: 40, contrast: 50 };
    await openAdjust(page);
    await setSlider(page, "#adjust-contrast", second.contrast);
    expected = adjustChannel(BG, adjustmentFactors(second));
    raw = (await captureOcrAllInput(page, 1, W, H)).raw;
    expect(countDiffering(raw, bottom, expected, 2)).toBe(0);
    expect(Math.abs(pixel(raw, 20, 20) - expected)).toBeLessThanOrEqual(2);

    // Reset: back to the original gray, erased area included.
    await openAdjust(page);
    await page.click("#btn-adjust-reset");
    await expect(page.locator("#btn-adjust-reset")).toBeDisabled();
    await expect(page.locator("#adjust-brightness")).toHaveValue("0");
    raw = (await captureOcrAllInput(page, 2, W, H)).raw;
    expect(countDiffering(raw, bottom, BG, 2)).toBe(0);
  });

  test("the adjustment carries over PDF pages and resets for a new file", async ({ page }) => {
    await openViewer(
      page,
      await svgToGrayscalePng('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="100%" height="100%" fill="#fff"/></svg>'),
    );
    await page.setInputFiles("#file-input", {
      name: "hello.pdf",
      mimeType: "application/pdf",
      buffer: readFileSync(resolve(HERE, "fixtures/hello-3page.pdf")),
    });
    await expect(page.locator("#status")).toContainText("page 1 / 3");
    await openAdjust(page);
    await setSlider(page, "#adjust-brightness", -50); // white → 128
    await page.click("#btn-pdf-next");
    await expect(page.locator("#status")).toContainText("page 2 / 3");
    await expect(page.locator("#adjust-brightness")).toHaveValue("-50");
    await page.click("#btn-ocr-all");
    // The paper (the brightest pixel) went from white to ~128.
    const page2 = await readRaw(await captureOcrInput(page, 0));
    expect(Math.abs(brightest(page2) - 128)).toBeLessThanOrEqual(2);

    // A new file starts unadjusted.
    await page.setInputFiles("#file-input", {
      name: "white.png",
      mimeType: "image/png",
      buffer: await svgToGrayscalePng('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="100%" height="100%" fill="#fff"/></svg>'),
    });
    await expect(page.locator("#status")).toContainText("300×200");
    await expect(page.locator("#adjust-brightness")).toHaveValue("0");
    await page.click("#btn-ocr-all");
    const fresh = await readRaw(await captureOcrInput(page, 1));
    expect(brightest(fresh)).toBe(255);
  });
});
