import type { Mermaid } from "mermaid";
import { useEffect, useId, useState } from "react";
import { Skeleton } from "./ui/skeleton.tsx";

let loading: Promise<Mermaid> | null = null;

/** Mermaid is large: loaded on the first report that has a diagram, then reused. */
export function loadMermaid(): Promise<Mermaid> {
  loading ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      // The diagram comes from the engine, which read an untrusted transcript: no HTML, no scripts.
      securityLevel: "strict",
      theme: "base",
      fontFamily: '"Inter Variable", ui-sans-serif, system-ui, sans-serif',
      themeVariables: {
        darkMode: true,
        background: "#1b1b1e",
        primaryColor: "#232327",
        primaryTextColor: "#ededed",
        primaryBorderColor: "#4fb0fe",
        secondaryColor: "#1b1b1e",
        tertiaryColor: "#161618",
        lineColor: "#8a8a90",
        textColor: "#ededed",
        mainBkg: "#232327",
        nodeBorder: "#4fb0fe",
        clusterBkg: "#161618",
        clusterBorder: "#3a3a40",
        edgeLabelBackground: "#1b1b1e",
        actorBkg: "#232327",
        actorBorder: "#4fb0fe",
        actorTextColor: "#ededed",
        signalColor: "#ededed",
        signalTextColor: "#ededed",
        noteBkgColor: "#232327",
        noteTextColor: "#ededed",
        fontSize: "14px",
      },
    });
    return mermaid;
  });
  return loading;
}

type State = { svg: string } | { error: string } | null;

/** SVG by diagram source: a remount (new page visit, tab switch) shows it at once, without redrawing. */
const rendered = new Map<string, string>();

export function MermaidDiagram({ code }: { code: string }) {
  const id = `mermaid-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const cached = rendered.get(code);
  const [state, setState] = useState<State>(cached ? { svg: cached } : null);

  useEffect(() => {
    const hit = rendered.get(code);
    if (hit) {
      setState({ svg: hit });
      return;
    }
    let stale = false;
    setState(null);
    loadMermaid()
      .then((mermaid) => mermaid.render(id, code))
      .then(
        ({ svg }) => {
          rendered.set(code, svg);
          if (!stale) setState({ svg });
        },
        (e: Error) => !stale && setState({ error: e.message }),
      );
    return () => {
      stale = true;
    };
  }, [code, id]);

  if (state === null) {
    return <Skeleton aria-busy="true" aria-label="Dessin du schéma" className="my-4 h-56" />;
  }
  if ("error" in state) {
    return (
      <figure className="my-4 space-y-2">
        <figcaption role="alert" className="text-[13px] text-destructive">
          Schéma illisible, le code produit par le moteur est affiché tel quel.
        </figcaption>
        <pre>
          <code>{code}</code>
        </pre>
      </figure>
    );
  }
  return (
    <figure
      className="diagram my-4 overflow-x-auto rounded-lg bg-card p-6 shadow-[inset_0_0_0_0.5px_rgb(255_255_255/0.09)]"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG produced by mermaid in strict mode, which sanitizes labels
      dangerouslySetInnerHTML={{ __html: state.svg }}
    />
  );
}
