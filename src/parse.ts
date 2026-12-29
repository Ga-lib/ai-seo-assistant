/** Reads the parts of an HTML page that the checks need, using the Workers HTMLRewriter. */

export interface Page {
  titles: string[];
  descriptions: string[];
  headings: { level: number; text: string }[];
  images: { src: string; alt: string | null }[];
  links: string[];
  canonicals: string[];
  viewport: string | null;
  robotsMeta: string;
  base: string | null;
  lang: string;
  text: string;
  /** The same text, split by whether it is the label of a link. */
  ownText: string;
  linkText: string;
}

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", reg: "®", trade: "™", middot: "·", bull: "•",
};

export function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] !== "#") return NAMED[name.toLowerCase()] ?? whole;
    const code = name[1] === "x" || name[1] === "X" ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

export const clean = (text: string): string => decode(text).replace(/\s+/g, " ").trim();

const BLOCK = "p,div,li,br,td,th,tr,section,article,header,footer,nav,main,aside,button,h1,h2,h3,h4,h5,h6,dt,dd,figcaption,blockquote";

export async function parsePage(html: string): Promise<Page> {
  const page: Page = { titles: [], descriptions: [], headings: [], images: [], links: [], canonicals: [], viewport: null, robotsMeta: "", base: null, lang: "", text: "", ownText: "", linkText: "" };
  let hidden = 0;
  let inTitle = false;
  let heading: { level: number; text: string } | null = null;
  const chunks: string[] = [];
  let size = 0;
  let inLink = 0;
  const own: string[] = [];
  const labels: string[] = [];
  const attr = (el: Element, name: string): string => decode(el.getAttribute(name) ?? "").trim();
  const whileOpen = (el: Element, open: () => void, close: () => void): void => {
    try {
      el.onEndTag(close);
      open();
    } catch {
      // A tag that cannot have content, such as a self-closing <svg/>.
    }
  };

  const rewriter = new HTMLRewriter()
    .on("html", { element: (el) => void (page.lang = attr(el, "lang")) })
    .on("script,style,noscript,template,svg", { element: (el) => whileOpen(el, () => hidden++, () => void hidden--) })
    .on("title", {
      element(el) {
        if (hidden) return;
        page.titles.push("");
        whileOpen(el, () => (inTitle = true), () => void (inTitle = false));
      },
      text(t) {
        if (inTitle) page.titles[page.titles.length - 1] += t.text;
      },
    })
    .on("meta", {
      element(el) {
        const name = attr(el, "name").toLowerCase();
        const content = attr(el, "content");
        if (name === "description") page.descriptions.push(content.replace(/\s+/g, " "));
        if (name === "viewport") page.viewport = content;
        if (name === "robots" || name === "googlebot") page.robotsMeta += " " + content.toLowerCase();
      },
    })
    .on("link[rel]", {
      element(el) {
        if (attr(el, "rel").toLowerCase().split(/\s+/).includes("canonical")) page.canonicals.push(attr(el, "href"));
      },
    })
    .on("base[href]", { element: (el) => void (page.base ??= attr(el, "href")) })
    .on("a[href]", {
      element(el) {
        if (page.links.length < 2000) page.links.push(attr(el, "href"));
        whileOpen(el, () => inLink++, () => void (inLink--, labels.push(" ")));
      },
    })
    .on("img", {
      element(el) {
        if (page.images.length >= 2000) return;
        const alt = el.getAttribute("alt");
        page.images.push({ src: attr(el, "src") || attr(el, "data-src"), alt: alt === null ? null : decode(alt).trim() });
        if (heading && alt) heading.text += " " + alt + " ";
      },
    })
    .on("h1,h2,h3,h4,h5,h6", {
      element(el) {
        if (hidden || page.headings.length >= 200) return;
        const item = { level: Number(el.tagName[1]), text: "" };
        page.headings.push(item);
        whileOpen(el, () => (heading = item), () => void (heading = null));
      },
    })
    .on(BLOCK, {
      element() {
        chunks.push(" ");
        own.push(" ");
        if (heading) heading.text += " ";
      },
    })
    // Document level, so that pages without a <body> tag are read too.
    .onDocument({
      text(t) {
        if (hidden || inTitle || size > 60_000) return;
        chunks.push(t.text);
        (inLink ? labels : own).push(t.text);
        size += t.text.length;
        if (heading) heading.text += t.text;
      },
    });

  await rewriter.transform(new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } })).arrayBuffer();
  page.titles = page.titles.map(clean);
  page.headings = page.headings.map((h) => ({ level: h.level, text: clean(h.text).slice(0, 200) }));
  page.text = clean(chunks.join(""));
  page.ownText = clean(own.join(""));
  page.linkText = clean(labels.join(""));
  return page;
}
