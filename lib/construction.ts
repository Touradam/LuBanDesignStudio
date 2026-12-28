import { Vector3 } from "three";
import { z } from "zod";
import { checkedFrame } from "./placement";
import { edgeState, referenceSchema, supportSchema, type FaceSupport, type Reference } from "./reference-schema";
import { angle, arc, distance, EPS, frames, identifier, local, positive, signedDistance, vectorIn,
  type Entity, type Frame, type Plane, type XYZ } from "./sketch";

const datum = z.string().regex(/^datum:[\w-]{1,64}$/, "Select a construction reference.");
const plane = z.union([datum, z.enum(["plane:XY","plane:XZ","plane:YZ"])]);
const axis = z.union([datum, z.enum(["axis:X","axis:Y","axis:Z"])]);
const coordinate = z.number().min(-50000).max(50000);
const reverse = z.boolean();
const spec = z.discriminatedUnion("type", [
  z.strictObject({ type:z.literal("offset"), plane:z.union([plane,supportSchema]), distance:coordinate, reverse }),
  z.strictObject({ type:z.literal("midplane"), a:plane, b:plane, reverse }),
  z.strictObject({ type:z.literal("three"), a:datum, b:datum, c:datum, reverse }),
  z.strictObject({ type:z.literal("angled"), plane, axis, angle:z.number().min(-2*Math.PI).max(2*Math.PI), reverse }),
  z.strictObject({ type:z.literal("perpendicular"), sketch:identifier, edge:identifier, point:datum, reverse }),
  z.strictObject({ type:z.literal("through"), a:datum, b:datum, reverse }),
  z.strictObject({ type:z.literal("edge"), ref:referenceSchema, reverse }),
  z.strictObject({ type:z.literal("cylinder"), ref:referenceSchema, reverse }),
  z.strictObject({ type:z.literal("intersection"), a:plane, b:plane, reverse }),
  z.strictObject({ type:z.literal("normal"), plane, point:datum, reverse }),
  z.strictObject({ type:z.literal("xyz"), x:coordinate, y:coordinate, z:coordinate, reverse }),
  z.strictObject({ type:z.literal("midpoint"), a:datum, b:datum, reverse }),
  z.strictObject({ type:z.literal("edgeMid"), ref:referenceSchema, reverse }),
  z.strictObject({ type:z.literal("center"), ref:referenceSchema, reverse }),
  z.strictObject({ type:z.literal("pierce"), axis, plane, reverse }),
]);
export const constructionSchema = z.strictObject({
  kind:z.literal("datum"), target:identifier, name:z.string().trim().min(1).max(64),
  visible:z.boolean(), inputs:z.array(z.string().max(80)).max(3), spec,
});
export type Construction = z.infer<typeof constructionSchema>;
export type ConstructionSpec = Construction["spec"];
export type Resolved = {kind:"plane";frame:Frame} | {kind:"axis";point:XYZ;direction:XYZ} | {kind:"point";point:XYZ};
export function datumType(s: ConstructionSpec): Resolved["kind"] {
  switch (s.type) {
    case "offset": case "midplane": case "three": case "angled": case "perpendicular": return "plane";
    case "through": case "edge": case "cylinder": case "intersection": case "normal": return "axis";
    default: return "point";
  }
}
export function datumReference(s: ConstructionSpec) {
  if ("ref" in s) return s.ref;
  if (s.type === "offset" && typeof s.plane !== "string") return s.plane.reference;
}
export function datumInputs(s: ConstructionSpec): string[] {
  const ref = datumReference(s);
  if (ref) return [edgeState(ref)];
  if ("a" in s) return [s.a, s.b, ...("c" in s ? [s.c] : [])];
  if (s.type === "perpendicular") return [`sketch:${s.sketch}`,s.point];
  if ("plane" in s && typeof s.plane === "string") {
    const inputs = [s.plane];
    if ("axis" in s && s.axis.startsWith("datum:")) inputs.push(s.axis);
    if ("point" in s) inputs.push(s.point);
    return inputs;
  }
  return [];
}

// The evaluator supplies historical B-rep data in world coordinates. No OCCT
// handles, display indices or sampled polylines enter a datum definition.
export type DatumSources = {
  face(support:FaceSupport):Frame;
  geometry(ref:Reference): {point:XYZ;direction?:XYZ;end?:XYZ};
  path(sketch:string,edge:string):{frame:Frame;entity:Entity};
};
const vec = (p:XYZ) => new Vector3(...p);
const unit = (v:Vector3, message:string) => {
  if (!(v.length() > 1e-9)) throw Error(message);
  return v.normalize();
};
function position(v:Vector3):XYZ {
  if (!v.toArray().every(x => Number.isFinite(x) && Math.abs(x) <= 50000 + EPS))
    throw Error("Construction origin outside ±50,000 mm. Check the reference angles and distances.");
  return v.toArray();
}
function tangentAt(frame:Frame, entity:Entity, p:XYZ) {
  const [x,y,z] = local(frame,p);
  const error = "Choose a point on the selected line segment or circular arc.";
  if (Math.abs(z) > EPS) throw Error(error);
  if (entity.kind === "line") {
    const [dx,dy] = [entity.b[0]-entity.a[0],entity.b[1]-entity.a[1]];
    const length = Math.hypot(dx,dy), u = x-entity.a[0], v = y-entity.a[1];
    const along = (u*dx+v*dy)/length;
    if (along < -EPS || along > length+EPS || Math.abs(u*dy-v*dx) > EPS*length) throw Error(error);
    return vec(vectorIn(frame,[dx,dy,0]));
  }
  if (entity.kind !== "arc") throw Error(error);
  const {center,radius,start,sweep} = arc(entity.a,entity.through,entity.b);
  const sign = Math.sign(sweep), t = positive(sign*(angle(center,[x,y])-start));
  if (Math.abs(distance(center,[x,y])-radius) > EPS ||
    (t > Math.abs(sweep)+EPS/radius && distance(entity.a,[x,y]) > EPS)) throw Error(error);
  return vec(vectorIn(frame,[center[1]-y,x-center[0],0])).multiplyScalar(sign);
}

export function resolveDatum(s:ConstructionSpec, values:ReadonlyMap<string,Resolved>, sources:DatumSources):Resolved {
  function get<K extends Resolved["kind"]>(id:string, kind:K) {
    const item = values.get(id.slice(6));
    if (item?.kind !== kind) throw Error(`Missing or incompatible ${kind}: ${id}. Reselect the reference.`);
    return item as Extract<Resolved,{kind:K}>;
  }
  const point = (id:string) => vec(get(id,"point").point);
  const frame = (id:string) => id.startsWith("plane:") ? frames[id.slice(6) as Plane] : get(id,"plane").frame;
  function line(id:string) {
    if (id.startsWith("axis:")) return {p:new Vector3(), d:new Vector3().setComponent("XYZ".indexOf(id[5]),1)};
    const a = get(id,"axis");
    return {p:vec(a.point),d:vec(a.direction)};
  }
  const sign = s.reverse ? -1 : 1;
  const asPoint = (p:Vector3):Resolved => ({kind:"point",point:position(p)});
  const asAxis = (p:Vector3,d:Vector3):Resolved => ({
    kind:"axis",point:position(p),direction:unit(d,"Choose two distinct points or a nonzero axis.").multiplyScalar(sign).toArray(),
  });
  function asPlane(o:Vector3,u:Vector3,n:Vector3, sense=sign):Resolved {
    unit(n,"Plane normal is undefined. Choose non-collinear points.").multiplyScalar(sense);
    unit(u.projectOnPlane(n),"Plane horizontal direction is undefined.");
    return {kind:"plane",frame:checkedFrame({origin:position(o),u:u.toArray(),normal:n.toArray(),v:n.cross(u).toArray()})};
  }
  switch (s.type) {
    case "offset": {
      const f = typeof s.plane === "string" ? frame(s.plane) : sources.face(s.plane);
      return asPlane(vec(f.origin).addScaledVector(vec(f.normal),sign*s.distance),vec(f.u),vec(f.normal),1);
    }
    case "midplane": {
      const a = frame(s.a), b = frame(s.b), n = vec(a.normal);
      if (n.clone().cross(vec(b.normal)).length()>1e-9) throw Error("Midplane needs parallel planes.");
      const gap = signedDistance(a,b.origin);
      if (Math.abs(gap)<EPS) throw Error("Choose two distinct parallel planes.");
      return asPlane(vec(a.origin).addScaledVector(n,gap/2),vec(a.u),n);
    }
    case "three": {
      const p = point(s.a), u = point(s.b).sub(p), v = point(s.c).sub(p);
      const n = u.clone().cross(v);
      if (n.length() <= EPS*Math.max(u.length(),v.length())) throw Error("Choose three distinct non-collinear points.");
      return asPlane(p,u,n);
    }
    case "angled": {
      const f = frame(s.plane), {p,d} = line(s.axis);
      const rotate = (v:Vector3) => v.applyAxisAngle(d,sign*s.angle);
      return asPlane(rotate(vec(f.origin).sub(p)).add(p),rotate(vec(f.u)),rotate(vec(f.normal)),1);
    }
    case "perpendicular": {
      const p = point(s.point), path = sources.path(s.sketch,s.edge);
      return asPlane(p,vec(path.frame.normal),tangentAt(path.frame,path.entity,p.toArray()));
    }
    case "through": {
      const a = point(s.a), d = point(s.b).sub(a);
      if (d.length() <= EPS) throw Error("Choose two distinct points.");
      return asAxis(a,d);
    }
    case "normal": return asAxis(point(s.point),vec(frame(s.plane).normal));
    case "intersection": {
      const a = frame(s.a), b = frame(s.b), n = vec(a.normal), m = vec(b.normal);
      const d = unit(n.clone().cross(m),"Parallel planes have no unique intersection axis.");
      const u = d.clone().cross(n);
      return asAxis(vec(a.origin).addScaledVector(u,-signedDistance(b,a.origin)/m.dot(u)),d);
    }
    case "xyz": return asPoint(new Vector3(s.x,s.y,s.z));
    case "midpoint": return asPoint(point(s.a).lerp(point(s.b),0.5));
    case "pierce": {
      const {p,d} = line(s.axis), f = frame(s.plane), scale = d.dot(vec(f.normal));
      if (Math.abs(scale)<1e-9) throw Error("Axis is parallel to or lies in the plane. Choose a crossing axis.");
      return asPoint(p.addScaledVector(d,-signedDistance(f,p.toArray())/scale));
    }
    default: {
      const {point:p,direction,end} = sources.geometry(s.ref);
      if (s.type === "center" && s.ref.kind==="edge" && ["circle","closed:circle"].includes(s.ref.type)) return asPoint(vec(p));
      if (s.type === "cylinder" && s.ref.kind==="face" && s.ref.type==="cylinder" && direction) return asAxis(vec(p),vec(direction));
      if (s.ref.kind==="edge" && s.ref.type==="line" && end) {
        if (s.type==="edgeMid") return asPoint(vec(p).lerp(vec(end),0.5));
        if (s.type==="edge") return asAxis(vec(p),vec(end).sub(vec(p)));
      }
      throw Error("Incompatible construction support. Reselect the edge or cylindrical face.");
    }
  }
}
