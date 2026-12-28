import { useMemo, type ReactNode } from "react";
import { Canvas } from "@react-three/fiber";
import { Bounds, OrbitControls } from "@react-three/drei";
import { GraphicsBoundary } from "../viewport";
import { Surface } from "../extrude/preview";
import { Highlight, Picking } from "../selection";
import type { Solid } from "../../lib/kernel";
import type { Part } from "../../lib/model";
import type { Edge } from "../../lib/topology";
import { placement } from "../../lib/placement";
import { EvaluatedScene } from "../../lib/support";

export function View({ title, caption, part, children }: {
  title: string; caption: string; part: Part; children: ReactNode;
}) {
  return <section className="prism-preview" aria-label={title}>
    <GraphicsBoundary>
      <Canvas frameloop="demand" camera={{ position: [120, -185, 145], up: [0, 0, 1], fov: 36 }} dpr={[1, 2]}>
        <hemisphereLight intensity={1.6} />
        <directionalLight intensity={2} position={[4, -3, 7]} />
        <directionalLight intensity={1.2} position={[-4, 1, -3]} />
        <OrbitControls makeDefault enableDamping={false} />
        <Bounds fit clip observe margin={1.25}>
          <group matrixAutoUpdate={false} matrix={placement(part)}>{children}</group>
        </Bounds>
      </Canvas>
    </GraphicsBoundary>
    <strong>{title}</strong><span className="preview-caption">{caption}</span>
  </section>;
}

export function FinishViews({ part, stock, result, selected, hover, highlight, toggle, caption }: {
  part: Part; stock: Solid; result?: Solid; selected: Edge[]; hover?: Edge;
  highlight: (e?: Edge) => void; toggle: (e: Edge) => void; caption: string;
}) {
  const scene = useMemo(() => new EvaluatedScene([[part.id, stock]]), [part.id, stock]);
  return <div className="finish-views">
    <View title="Select edges" part={part} caption={`${selected.length} selected · Click an edge to toggle`}>
      <Surface data={stock} body={part.id} />
      <Picking editor={{ mode: "edge", busy: false, preview: undefined, scene,
        pick: hit => { if (hit?.element.kind === "edge") toggle(hit.element); } }}
        hover={hit => highlight(hit?.element.kind === "edge" ? hit.element : undefined)} />
      {selected.map(e => <Highlight key={e.id} solid={stock} element={e} />)}
      {hover && <Highlight solid={stock} element={hover} hover reveal />}
    </View>
    <View title="Preview" part={part} caption={caption}>
      <Surface key={result ? "finished" : "stock"} data={result ?? stock} />
      {result?.finishFaces?.map(i => <Highlight key={i} solid={result} element={result.topology.face[i]} />)}
    </View>
  </div>;
}
