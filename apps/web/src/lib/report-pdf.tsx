import {
  Document,
  Font,
  Image,
  Link,
  Page,
  pdf,
  StyleSheet,
  Text,
  View,
} from "@react-pdf/renderer";
import type { Code, ListItem, Nodes, PhrasingContent, Root, RootContent, Table } from "mdast";
import type { ReactNode } from "react";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { loadMermaid } from "../components/mermaid-diagram.tsx";
import { t } from "../i18n.ts";

// react-pdf hyphenates with English rules, which cuts French words in the wrong places.
Font.registerHyphenationCallback((word) => [word]);

const INK = "#111111";
const TEXT = "#2b2b2b";
const MUTED = "#7a7a7a";
const LINE = "#d9d9d9";
const LINK = "#1a5fb4";
const SOFT = "#f4f4f5";
/** A4 width (595 pt) minus the side margins. */
const CONTENT_WIDTH = 595 - 2 * 54;

const s = StyleSheet.create({
  page: {
    paddingTop: 56,
    paddingBottom: 64,
    paddingHorizontal: 54,
    fontFamily: "Helvetica",
    fontSize: 10.5,
    lineHeight: 1.45,
    color: TEXT,
  },
  h1: { fontWeight: 700, fontSize: 20, lineHeight: 1.2, color: INK, marginBottom: 8 },
  h2: {
    fontWeight: 700,
    fontSize: 14,
    color: INK,
    marginTop: 16,
    paddingTop: 10,
    borderTopWidth: 0.5,
    borderTopColor: LINE,
    marginBottom: 6,
  },
  h3: { fontWeight: 700, fontSize: 12, color: INK, marginTop: 10, marginBottom: 4 },
  // Left aligned: react-pdf mismeasures justified lines that mix fonts and spill past the margin.
  p: { marginBottom: 7 },
  pTight: { marginBottom: 2 },
  list: { marginBottom: 7 },
  item: { flexDirection: "row", marginBottom: 3 },
  bullet: { width: 16, color: MUTED },
  itemBody: { flex: 1 },
  stamp: { fontSize: 8.5, color: MUTED },
  code: { fontFamily: "Courier", fontSize: 9.5 },
  pre: { fontFamily: "Courier", fontSize: 8.5, backgroundColor: SOFT, padding: 8, marginBottom: 8 },
  table: { borderWidth: 0.5, borderColor: LINE, marginBottom: 10 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: LINE },
  lastRow: { flexDirection: "row" },
  cell: { paddingVertical: 4, paddingHorizontal: 6 },
  headCell: { backgroundColor: SOFT },
  cellText: { fontSize: 9, lineHeight: 1.35 },
  headText: { fontSize: 9, lineHeight: 1.35, fontWeight: 700, color: INK },
  diagram: { marginVertical: 8, alignItems: "center" },
  quote: { borderLeftWidth: 2, borderLeftColor: LINE, paddingLeft: 10, marginBottom: 8 },
  rule: { borderBottomWidth: 0.5, borderBottomColor: LINE, marginVertical: 8 },
  footer: {
    position: "absolute",
    bottom: 28,
    left: 54,
    right: 54,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: MUTED,
  },
});

type Png = { data: string; width: number; height: number };

const face = (bold: boolean, italic: boolean) => ({
  fontWeight: bold ? 700 : 400,
  fontStyle: italic ? ("italic" as const) : ("normal" as const),
});

/** [mm:ss] become small grey marks, as in the app. */
function stamps(value: string): ReactNode[] {
  return value.split(/(\[\d+:\d{2}\])/).map((part, i) =>
    /^\[\d+:\d{2}\]$/.test(part) ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: static split of one text node
      <Text key={i} style={s.stamp}>
        {part.slice(1, -1)}
      </Text>
    ) : (
      part
    ),
  );
}

function inline(nodes: PhrasingContent[], bold = false, italic = false): ReactNode[] {
  return nodes.map((n, i) => {
    const key = `${n.type}-${i}`;
    switch (n.type) {
      case "text":
        // Plain text inherits its font from the enclosing Text: no extra run to measure.
        return stamps(n.value).map((part, j) =>
          // biome-ignore lint/suspicious/noArrayIndexKey: static split of one text node
          typeof part === "string" ? part : <Text key={`${key}-${j}`}>{part}</Text>,
        );
      case "strong":
        return (
          <Text key={key} style={face(true, italic)}>
            {inline(n.children, true, italic)}
          </Text>
        );
      case "emphasis":
        return (
          <Text key={key} style={face(bold, true)}>
            {inline(n.children, bold, true)}
          </Text>
        );
      case "delete":
        return <Text key={key}>{inline(n.children, bold, italic)}</Text>;
      case "inlineCode":
        return (
          <Text key={key} style={s.code}>
            {n.value}
          </Text>
        );
      case "link":
        return (
          <Link key={key} src={n.url} style={{ color: LINK, textDecoration: "none" }}>
            {inline(n.children, bold, italic)}
          </Link>
        );
      case "break":
        return "\n";
      default:
        return null;
    }
  });
}

const cellText = (cell: Table["children"][number]["children"][number]) =>
  cell.children.map((c) => ("value" in c ? c.value : "")).join("");

/** Column widths follow the longest text of each column, so a short "Horodatage" stays narrow. */
function tableView(table: Table, key: string): ReactNode {
  const columns = table.children[0]?.children.length ?? 0;
  const weights = Array.from({ length: columns }, (_, j) =>
    Math.min(
      60,
      Math.max(
        8,
        ...table.children.map(
          (r) => cellText(r.children[j] ?? { type: "tableCell", children: [] }).length,
        ),
      ),
    ),
  );
  const last = table.children.length - 1;
  return (
    <View key={key} style={s.table}>
      {table.children.map((row, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: table rows have no identity
        <View key={i} style={i === last ? s.lastRow : s.row} wrap={false}>
          {row.children.map((cell, j) => (
            <View
              // biome-ignore lint/suspicious/noArrayIndexKey: table cells have no identity
              key={j}
              style={
                i === 0
                  ? [s.cell, s.headCell, { flex: weights[j] }]
                  : [s.cell, { flex: weights[j] }]
              }
            >
              <Text style={i === 0 ? s.headText : s.cellText}>
                {inline(cell.children, i === 0)}
              </Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function block(
  n: RootContent,
  key: string,
  pngs: Map<string, Png | null>,
  tight = false,
): ReactNode {
  switch (n.type) {
    case "heading": {
      const style = n.depth === 1 ? s.h1 : n.depth === 2 ? s.h2 : s.h3;
      return (
        // A heading never ends a page alone: it needs room for a few lines after it.
        <Text key={key} style={style} minPresenceAhead={60}>
          {inline(n.children)}
        </Text>
      );
    }
    case "paragraph":
      return (
        <Text key={key} style={tight ? s.pTight : s.p}>
          {inline(n.children)}
        </Text>
      );
    case "list":
      return (
        <View key={key} style={s.list}>
          {n.children.map((item: ListItem, j) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: list items have no identity
            <View key={j} style={s.item}>
              <Text style={s.bullet}>{n.ordered ? `${(n.start ?? 1) + j}.` : "•"}</Text>
              <View style={s.itemBody}>
                {item.children.map((c, k) => block(c, `${key}-${j}-${k}`, pngs, true))}
              </View>
            </View>
          ))}
        </View>
      );
    case "table":
      return tableView(n, key);
    case "code": {
      const png = n.lang === "mermaid" ? pngs.get(n.value) : null;
      return png ? (
        <View key={key} style={s.diagram} wrap={false}>
          <Image src={png.data} style={{ width: png.width, height: png.height }} />
        </View>
      ) : (
        <Text key={key} style={s.pre}>
          {n.value}
        </Text>
      );
    }
    case "blockquote":
      return (
        <View key={key} style={s.quote}>
          {n.children.map((c, k) => block(c, `${key}-${k}`, pngs, tight))}
        </View>
      );
    case "thematicBreak":
      return <View key={key} style={s.rule} />;
    default:
      return null;
  }
}

/** Light theme and plain SVG text: an SVG with HTML labels cannot be drawn on a canvas. */
const PRINT_DIRECTIVE = `%%{init: ${JSON.stringify({
  theme: "base",
  htmlLabels: false,
  flowchart: { htmlLabels: false },
  themeVariables: {
    darkMode: false,
    fontFamily: "Helvetica, Arial, sans-serif",
    background: "#ffffff",
    primaryColor: SOFT,
    primaryTextColor: INK,
    primaryBorderColor: LINK,
    secondaryColor: "#ffffff",
    tertiaryColor: "#fafafa",
    lineColor: "#555555",
    textColor: INK,
    mainBkg: SOFT,
    nodeBorder: LINK,
    clusterBkg: "#fafafa",
    clusterBorder: LINE,
    edgeLabelBackground: "#ffffff",
    actorBkg: SOFT,
    actorBorder: LINK,
    actorTextColor: INK,
    signalColor: INK,
    signalTextColor: INK,
    noteBkgColor: "#fff8e0",
    noteTextColor: INK,
  },
})}}%%\n`;

let printed = 0;

/** Renders a diagram for paper, then rasterizes it at 3x so it stays sharp when zoomed. */
async function diagramPng(code: string): Promise<Png> {
  const mermaid = await loadMermaid();
  printed += 1;
  const { svg } = await mermaid.render(`pdf-diagram-${printed}`, PRINT_DIRECTIVE + code);
  const doc = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = doc.documentElement;
  const [, , w = 0, h = 0] = (root.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  if (!w || !h) throw new Error(t.diagramNoSize);
  root.setAttribute("width", String(w));
  root.setAttribute("height", String(h));
  root.removeAttribute("style");
  const img = new window.Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(root))}`;
  await img.decode();
  const scale = 3;
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error(t.canvasUnavailable);
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  // 1 CSS px = 0.75 pt; fit the page width and at most two thirds of its height.
  const width = Math.min(CONTENT_WIDTH, w * 0.75, (520 * w) / h);
  return { data: canvas.toDataURL("image/png"), width, height: (width * h) / w };
}

function collectDiagrams(node: Nodes, out: Code[] = []): Code[] {
  if (node.type === "code" && node.lang === "mermaid") out.push(node);
  if ("children" in node) for (const c of node.children) collectDiagrams(c, out);
  return out;
}

function ReportDocument(props: { title: string; tree: Root; pngs: Map<string, Png | null> }) {
  return (
    <Document title={props.title} creator="videorecap" producer="videorecap" language="fr">
      <Page size="A4" style={s.page}>
        {props.tree.children.map((n, i) => block(n, `b${i}`, props.pngs))}
        <View style={s.footer} fixed>
          <Text style={{ maxWidth: 380, maxLines: 1, textOverflow: "ellipsis" }}>
            {props.title}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

/** Builds the PDF of a report in the browser and downloads it, named after the video title. */
export async function downloadReportPdf(title: string, markdown: string): Promise<void> {
  const tree = unified().use(remarkParse).use(remarkGfm).parse(markdown) as Root;
  const pngs = new Map<string, Png | null>();
  for (const code of collectDiagrams(tree)) {
    // A diagram Mermaid cannot read falls back to its source text in the PDF.
    pngs.set(code.value, await diagramPng(code.value).catch(() => null));
  }
  const blob = await pdf(<ReportDocument title={title} tree={tree} pngs={pngs} />).toBlob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${
    title
      .replace(/[\\/:*?"<>|\n\r]+/g, "-")
      .slice(0, 120)
      .trim() || "compte-rendu"
  }.pdf`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
