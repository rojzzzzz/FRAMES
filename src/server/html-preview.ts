import sniffHtmlEncoding from 'html-encoding-sniffer';
import { defaultTreeAdapter, html, parse, serialize, type DefaultTreeAdapterTypes } from 'parse5';

export const htmlPreviewPolicy = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

const htmlElements = new Set(
  'html head body title style main article section nav aside header footer address h1 h2 h3 h4 h5 h6 hgroup div p pre blockquote hr br wbr span b i em strong small s u sub sup abbr cite code dfn kbd mark q ruby rp rt samp time var a ul ol li dl dt dd table caption colgroup col thead tbody tfoot tr th td figure figcaption picture img details summary data del ins bdi bdo label fieldset legend form input select option optgroup textarea button meter progress output'.split(' '),
);
const svgElements = new Set(
  'svg g defs symbol title desc style path rect circle ellipse line polyline polygon text tspan lineargradient radialgradient stop clippath mask pattern marker'.split(' '),
);
const attributes = new Set(
  'id class style title lang dir role hidden open alt width height align valign colspan rowspan span scope headers start reversed type media value min max step low high optimum checked selected disabled readonly placeholder for datetime viewbox preserveaspectratio x y x1 x2 y1 y2 cx cy r rx ry d points transform fill fill-opacity fill-rule stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray opacity offset stop-color stop-opacity gradientunits gradienttransform text-anchor dominant-baseline font-family font-size font-weight clip-path mask patternunits patterntransform marker-start marker-mid marker-end'.split(' '),
);
const embeddedImage = /^data:image\/(?:png|jpeg|gif|webp);base64,/i;

export function decodeHtml(bytes: Uint8Array): string {
  const encoding = sniffHtmlEncoding(bytes, { defaultEncoding: 'UTF-8' });
  return new TextDecoder(encoding).decode(bytes);
}

/** The pictures a card attached for its markup, by the `src` the markup uses, as `data:` addresses. */
export type InlineImages = Map<string, string>;
export const dataAddress = (mediaType: string, bytes: Uint8Array) => `data:${mediaType};base64,${Buffer.from(bytes).toString('base64')}`;

function inlineImages(document: DefaultTreeAdapterTypes.ParentNode, images: InlineImages) {
  const pending: DefaultTreeAdapterTypes.ParentNode[] = [document];
  while (pending.length) {
    const parent = pending.pop()!;
    for (const node of parent.childNodes) {
      if (!defaultTreeAdapter.isElementNode(node)) continue;
      if (node.tagName.toLowerCase() === 'img' && node.namespaceURI === html.NS.HTML) {
        for (const attribute of node.attrs) {
          if (attribute.name === 'src' && !attribute.namespace && images.has(attribute.value)) attribute.value = images.get(attribute.value)!;
        }
      }
      pending.push(node);
    }
  }
}

/** The source with the card's attached pictures written in, for an app that runs the original markup. */
export function htmlWithImages(bytes: Uint8Array, images: InlineImages): string {
  const source = decodeHtml(bytes);
  if (!images.size) return source;
  const document = parse(source);
  inlineImages(document, images);
  return serialize(document);
}

/** Projects a document into static markup before it reaches the sandboxed preview. */
export function htmlPreview(bytes: Uint8Array, images: InlineImages = new Map()): string {
  const document = parse(decodeHtml(bytes));
  if (images.size) inlineImages(document, images);
  const pending: DefaultTreeAdapterTypes.ParentNode[] = [document];
  while (pending.length) {
    const parent = pending.pop()!;
    parent.childNodes = parent.childNodes.filter(node => {
      if (!defaultTreeAdapter.isElementNode(node)) return true;
      const tag = node.tagName.toLowerCase();
      const allowed = node.namespaceURI === html.NS.HTML ? htmlElements : node.namespaceURI === html.NS.SVG ? svgElements : undefined;
      if (!allowed?.has(tag)) return false;
      node.attrs = node.attrs.filter(({ name, namespace, value }) => !namespace &&
        (attributes.has(name.toLowerCase()) || name.startsWith('aria-') || name.startsWith('data-') ||
          (tag === 'img' && name === 'src' && embeddedImage.test(value))));
      pending.push(node);
      return true;
    });
  }
  return serialize(document);
}
