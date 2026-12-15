import type { APIRoute } from "astro";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import sharp from "sharp";
import { getEmbedPages, menuPages } from "../../lib/embed-pages";
import { formatDate } from "../../lib/format";

export const prerender = true;

export async function getStaticPaths() {
  return (await getEmbedPages()).flatMap(page => page.date ? [{
    params: { slug: decodeURIComponent(page.path.slice(1, -1)) },
    props: { title: page.title, byline: page.collection ? `Kaushik Reddy · ${menuPages[page.collection].title}` : 'Kaushik Reddy', date: formatDate(page.date) },
  }] : []);
}

// Fontconfig lets Sharp load the same private faces on macOS as on the Linux builder.
if (process.platform === "darwin") process.env.PANGOCAIRO_BACKEND ??= "fc";

function fontFile(name: string) {
  return ["private/site-fonts/originals", "public/fonts"].map(dir => resolve(dir, name)).find(existsSync);
}

const width = 1200, height = 630, inset = 72;
const titleFont = fontFile("SuisseWorks-Book.otf");
const labelFont = fontFile("PPFragment-SansVariable.ttf");
const heading = { font: titleFont ? "Suisse Works Book 78" : "serif 78", fontfile: titleFont, color: "#353535", maxHeight: 380 };
const label = { font: labelFont ? "PP Fragment Sans Variable 36 @wght=375" : "sans-serif 36", fontfile: labelFont, color: "#626762", maxHeight: 60 };

function textLayer(text: string, style: typeof heading) {
  const escaped = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return sharp({ text: {
    text: `<span foreground="${style.color}">${escaped}</span>`,
    font: style.font, fontfile: style.fontfile,
    width: width - inset * 2, wrap: "word-char", rgba: true,
  } }).resize({ width: width - inset * 2, height: style.maxHeight, fit: "inside", withoutEnlargement: true })
    .png().toBuffer({ resolveWithObject: true });
}

export const GET: APIRoute<{ title: string; byline: string; date: string }> = async ({ props }) => {
  const [title, byline, date] = await Promise.all([
    textLayer(props.title.replace(/ (\S{1,5})$/u, "\u00a0$1"), heading),
    textLayer(props.byline, label), textLayer(props.date, label),
  ]);
  const headingOffset = Math.max(byline.info.height, date.info.height) + 38;
  const top = Math.round((height - headingOffset - title.info.height) / 2);
  const image = await sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
    .composite([
      { input: { create: { width: 12, height, channels: 3, background: "#2a7a57" } }, left: 0, top: 0 },
      { input: byline.data, left: inset, top },
      { input: date.data, left: width - date.info.width - inset, top },
      { input: title.data, left: inset, top: top + headingOffset },
    ]).png().toBuffer();
  return new Response(new Uint8Array(image), { headers: { "Content-Type": "image/png" } });
};
