// Implementation of the C facade in foundry_occt.h. Each function mirrors one call path of the app (through replicad or the
// app's own kernel modules) so that the native and WebAssembly sides of the stage 0 benchmark do the same OCCT work; the
// comment on each says which.
#include "foundry_occt.h"

#include <BOPAlgo_Options.hxx>
#include <BRepAlgoAPI_Common.hxx>
#include <BRepAlgoAPI_Cut.hxx>
#include <BRepAlgoAPI_Fuse.hxx>
#include <BRepAdaptor_Surface.hxx>
#include <BRepBndLib.hxx>
#include <BRepBuilderAPI_MakeEdge.hxx>
#include <BRepBuilderAPI_MakeWire.hxx>
#include <BRepBuilderAPI_Transform.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepFilletAPI_MakeFillet.hxx>
#include <BRepGProp.hxx>
#include <BRepLProp_SLProps.hxx>
#include <BRepLib.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepOffsetAPI_MakePipeShell.hxx>
#include <BRepOffsetAPI_MakeThickSolid.hxx>
#include <BRepOffsetAPI_ThruSections.hxx>
#include <BRepPrimAPI_MakeBox.hxx>
#include <BRepPrimAPI_MakeCylinder.hxx>
#include <BRepTools.hxx>
#include <BRep_Tool.hxx>
#include <Bnd_Box.hxx>
#include <GC_MakeArcOfCircle.hxx>
#include <GC_MakeSegment2d.hxx>
#include <GProp_GProps.hxx>
#include <Geom2d_Line.hxx>
#include <Geom_CylindricalSurface.hxx>
#include <IFSelect_ReturnStatus.hxx>
#include <Interface_Static.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <Message_PrinterOStream.hxx>
#include <OSD_ThreadPool.hxx>
#include <Poly_Triangulation.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <Standard_Failure.hxx>
#include <Standard_Version.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <NCollection_IndexedMap.hxx>
#include <NCollection_List.hxx>
#include <TopTools_ShapeMapHasher.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Shape.hxx>
#include <gp_Ax2.hxx>
#include <gp_Ax3.hxx>
#include <gp_Trsf.hxx>

#include <cmath>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <sstream>
#include <string>
#include <vector>

struct fo_shape {
  TopoDS_Shape shape;
};

struct fo_mesh {
  std::vector<float> vertices;
  std::vector<float> normals;
  std::vector<uint32_t> triangles;
  std::vector<int32_t> face_groups;
};

namespace {

thread_local std::string last_error;

void set_error(const std::string& message) { last_error = message; }

// Runs `body`, turning any exception into fo_last_error() and the given failure value.
template <typename T, typename F>
T guarded(T failure, const char* what, F&& body) {
  try {
    last_error.clear();
    return body();
  } catch (const Standard_Failure& error) {
    set_error(std::string(what) + ": " + error.ExceptionType() + " " + error.what());
  } catch (const std::exception& error) {
    set_error(std::string(what) + ": " + error.what());
  } catch (...) {
    set_error(std::string(what) + ": unknown exception");
  }
  return failure;
}

fo_shape* wrap(const TopoDS_Shape& shape, const char* what) {
  if (shape.IsNull()) throw std::runtime_error(std::string(what) + " gave a null shape");
  return new fo_shape{shape};
}

gp_Pnt point(const double p[3]) { return gp_Pnt(p[0], p[1], p[2]); }
gp_Dir direction(const double d[3]) { return gp_Dir(d[0], d[1], d[2]); }

NCollection_List<TopoDS_Shape> list_of(const fo_shape* const* shapes, size_t count) {
  NCollection_List<TopoDS_Shape> list;
  for (size_t i = 0; i < count; i++) list.Append(shapes[i]->shape);
  return list;
}

}  // namespace

extern "C" {

const char* fo_last_error(void) { return last_error.c_str(); }

const char* fo_occt_version(void) { return OCC_VERSION_COMPLETE; }

void fo_quiet(void) {
  const Handle(Message_Messenger)& messenger = Message::DefaultMessenger();
  messenger->RemovePrinters(STANDARD_TYPE(Message_PrinterOStream));
}

// As src/kernel.worker.js does for the threaded WebAssembly build: OSD_ThreadPool::DefaultPool(count),
// SetNbDefaultThreadsToLaunch(count), BOPAlgo_Options::SetParallelMode(true).
int fo_configure_threads(int threads) {
  return guarded(-1, "configure threads", [&] {
    if (threads <= 1) return 1;
    const Handle(OSD_ThreadPool)& pool = OSD_ThreadPool::DefaultPool(threads);
    pool->SetNbDefaultThreadsToLaunch(pool->NbThreads());
    BOPAlgo_Options::SetParallelMode(true);
    return pool->NbThreads();
  });
}

void fo_shape_free(fo_shape* shape) { delete shape; }

fo_shape* fo_make_box(const double origin[3], const double size[3]) {
  return guarded<fo_shape*>(nullptr, "box", [&] {
    BRepPrimAPI_MakeBox maker(point(origin), size[0], size[1], size[2]);
    return wrap(maker.Shape(), "box");
  });
}

fo_shape* fo_make_cylinder(double radius, double height, const double origin[3], const double axis[3]) {
  return guarded<fo_shape*>(nullptr, "cylinder", [&] {
    BRepPrimAPI_MakeCylinder maker(gp_Ax2(point(origin), direction(axis)), radius, height);
    return wrap(maker.Shape(), "cylinder");
  });
}

fo_shape* fo_make_line_edge(const double a[3], const double b[3]) {
  return guarded<fo_shape*>(nullptr, "line", [&] { return wrap(BRepBuilderAPI_MakeEdge(point(a), point(b)).Edge(), "line"); });
}

fo_shape* fo_make_arc_edge(const double a[3], const double middle[3], const double b[3]) {
  return guarded<fo_shape*>(nullptr, "arc", [&] {
    GC_MakeArcOfCircle arc(point(a), point(middle), point(b));
    return wrap(BRepBuilderAPI_MakeEdge(arc.Value()).Edge(), "arc");
  });
}

fo_shape* fo_make_wire(const fo_shape* const* edges, size_t count) {
  return guarded<fo_shape*>(nullptr, "wire", [&] {
    BRepBuilderAPI_MakeWire maker;
    for (size_t i = 0; i < count; i++) maker.Add(TopoDS::Edge(edges[i]->shape));
    return wrap(maker.Wire(), "wire");
  });
}

// replicad makeHelix: a 2D line on a cylindrical surface, made into an edge, then its 3D curve built.
fo_shape* fo_make_helix(double pitch, double height, double radius, const double centre[3], const double axis[3], int left) {
  return guarded<fo_shape*>(nullptr, "helix", [&] {
    Handle(Geom2d_Line) line = new Geom2d_Line(gp_Pnt2d(0, 0), gp_Dir2d(left ? -2 * M_PI : 2 * M_PI, pitch));
    const double turns = height / pitch;
    const gp_Pnt2d start = line->Value(0);
    const gp_Pnt2d stop = line->Value(turns * std::sqrt(std::pow(2 * M_PI, 2) + pitch * pitch));
    GC_MakeSegment2d segment(start, stop);
    Handle(Geom_CylindricalSurface) surface = new Geom_CylindricalSurface(gp_Ax3(point(centre), direction(axis)), radius);
    TopoDS_Edge edge = BRepBuilderAPI_MakeEdge(segment.Value(), surface).Edge();
    TopoDS_Wire wire = BRepBuilderAPI_MakeWire(edge).Wire();
    BRepLib::BuildCurves3d(wire);
    return wrap(wire, "helix");
  });
}

fo_shape* fo_translate(const fo_shape* shape, const double v[3]) {
  return guarded<fo_shape*>(nullptr, "translate", [&] {
    gp_Trsf trsf;
    trsf.SetTranslation(gp_Vec(v[0], v[1], v[2]));
    BRepBuilderAPI_Transform transform(shape->shape, trsf, true, false);
    return wrap(transform.ModifiedShape(shape->shape), "translate");
  });
}

// replicad cutShape / fuseShapes / intersectShapes and src/kernel.js booleanOf: default options unless stated, then
// SimplifyResult(true, true, 0.001) when asked.
fo_shape* fo_boolean(int kind, const fo_shape* const* args, size_t nargs, const fo_shape* const* tools, size_t ntools,
                     const fo_boolean_options* options) {
  return guarded<fo_shape*>(nullptr, "boolean", [&] {
    BRepAlgoAPI_Cut cut;
    BRepAlgoAPI_Fuse fuse;
    BRepAlgoAPI_Common common;
    BRepAlgoAPI_BooleanOperation& builder = kind == FO_CUT ? static_cast<BRepAlgoAPI_BooleanOperation&>(cut)
                                            : kind == FO_FUSE ? static_cast<BRepAlgoAPI_BooleanOperation&>(fuse)
                                                              : static_cast<BRepAlgoAPI_BooleanOperation&>(common);
    builder.SetArguments(list_of(args, nargs));
    builder.SetTools(list_of(tools, ntools));
    if (options && options->non_destructive) builder.SetNonDestructive(true);
    if (options && options->glue_full) builder.SetGlue(BOPAlgo_GlueFull);
    if (options && options->fuzzy > 0) builder.SetFuzzyValue(options->fuzzy);
    builder.Build();
    if (builder.HasErrors() || !builder.IsDone()) throw std::runtime_error("OCCT Boolean reported errors");
    if (!options || options->simplify) builder.SimplifyResult(true, true, 0.001);
    return wrap(builder.Shape(), "boolean");
  });
}

// src/kernel.js round step and replicad filletShape: ChFi3d_Rational, one Add(radius, edge) per edge.
fo_shape* fo_fillet(const fo_shape* shape, const fo_shape* const* edges, size_t count, double radius) {
  return guarded<fo_shape*>(nullptr, "fillet", [&] {
    BRepFilletAPI_MakeFillet builder(shape->shape, ChFi3d_Rational);
    for (size_t i = 0; i < count; i++) builder.Add(radius, TopoDS::Edge(edges[i]->shape));
    builder.Build();
    if (!builder.IsDone()) throw std::runtime_error("OCCT fillet not done");
    return wrap(builder.Shape(), "fillet");
  });
}

// src/shell-kernel.js offset(): MakeThickSolidByJoin with Skin, no intersection, no self-intersection, Arc join.
fo_shape* fo_thick_solid(const fo_shape* shape, const fo_shape* const* faces, size_t count, double offset, double tolerance) {
  return guarded<fo_shape*>(nullptr, "thick solid", [&] {
    BRepOffsetAPI_MakeThickSolid builder;
    builder.MakeThickSolidByJoin(shape->shape, list_of(faces, count), offset, tolerance, BRepOffset_Skin, false, false, GeomAbs_Arc, false);
    if (!builder.IsDone()) throw std::runtime_error("OCCT thick solid not done");
    return wrap(builder.Shape(), "thick solid");
  });
}

// replicad genericSweep(profile, spine, { frenet: true }): right-corner transitions, Frenet, no contact, no correction, solid.
fo_shape* fo_pipe_solid(const fo_shape* profile, const fo_shape* spine) {
  return guarded<fo_shape*>(nullptr, "pipe", [&] {
    BRepOffsetAPI_MakePipeShell builder(TopoDS::Wire(spine->shape));
    builder.SetTransitionMode(BRepBuilderAPI_RightCorner);
    builder.SetMode(true);
    builder.Add(profile->shape, false, false);
    builder.Build();
    if (!builder.IsDone()) throw std::runtime_error("OCCT pipe shell not done");
    builder.MakeSolid();
    return wrap(builder.Shape(), "pipe");
  });
}

// src/form-kernel.js loft: ThruSections(solid, smooth, 1e-6), the default compatibility check.
fo_shape* fo_loft(const fo_shape* const* wires, size_t count) {
  return guarded<fo_shape*>(nullptr, "loft", [&] {
    BRepOffsetAPI_ThruSections builder(true, false, 1e-6);
    for (size_t i = 0; i < count; i++) builder.AddWire(TopoDS::Wire(wires[i]->shape));
    builder.Build();
    if (!builder.IsDone()) throw std::runtime_error("OCCT loft not done");
    return wrap(builder.Shape(), "loft");
  });
}

size_t fo_sub_shapes(const fo_shape* shape, int kind, fo_shape** out, size_t capacity) {
  return guarded<size_t>(0, "sub-shapes", [&] {
    NCollection_IndexedMap<TopoDS_Shape, TopTools_ShapeMapHasher> map;
    TopExp::MapShapes(shape->shape, static_cast<TopAbs_ShapeEnum>(kind), map);
    const size_t count = static_cast<size_t>(map.Extent());
    for (size_t i = 0; i < count && i < capacity; i++) out[i] = new fo_shape{map(static_cast<int>(i) + 1)};
    return count;
  });
}

int fo_bbox_centre(const fo_shape* shape, double out[4]) {
  return guarded(1, "bounding box", [&] {
    Bnd_Box box;
    BRepBndLib::Add(shape->shape, box, false);
    const gp_Pnt lo = box.CornerMin(), hi = box.CornerMax();
    out[0] = (lo.X() + hi.X()) / 2;
    out[1] = (lo.Y() + hi.Y()) / 2;
    out[2] = (lo.Z() + hi.Z()) / 2;
    out[3] = hi.Z();
    return 0;
  });
}

int fo_is_valid(const fo_shape* shape) {
  return guarded(0, "check", [&] { return BRepCheck_Analyzer(shape->shape, true, false).IsValid() ? 1 : 0; });
}

int fo_metrics_of(const fo_shape* shape, fo_metrics* out) {
  return guarded(1, "metrics", [&] {
    GProp_GProps volume, area;
    BRepGProp::VolumeProperties(shape->shape, volume, false, false, false);
    BRepGProp::SurfaceProperties(shape->shape, area, false, false);
    out->volume = volume.Mass();
    out->area = area.Mass();
    const auto count = [&](TopAbs_ShapeEnum kind) {
      NCollection_IndexedMap<TopoDS_Shape, TopTools_ShapeMapHasher> map;
      TopExp::MapShapes(shape->shape, kind, map);
      return static_cast<size_t>(map.Extent());
    };
    out->solids = count(TopAbs_SOLID);
    out->faces = count(TopAbs_FACE);
    out->edges = count(TopAbs_EDGE);
    out->vertices = count(TopAbs_VERTEX);
    out->valid = BRepCheck_Analyzer(shape->shape, true, false).IsValid() ? 1 : 0;
    return 0;
  });
}

// replicad-opencascadejs build-config/wrappers/mesh-extractor.cpp (ReplicadMeshExtractor::extract), same steps and layout.
fo_mesh* fo_mesh_extract(const fo_shape* input, double tolerance, double angular, int parallel) {
  return guarded<fo_mesh*>(nullptr, "mesh", [&] {
    const TopoDS_Shape& shape = input->shape;
    BRepTools::Clean(shape, false);
    BRepMesh_IncrementalMesh mesher(shape, tolerance, false, angular, parallel != 0);
    auto* result = new fo_mesh();
    size_t nodes = 0, triangles = 0, faces = 0;
    for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next()) {
      TopLoc_Location location;
      Handle(Poly_Triangulation) triangulation = BRep_Tool::Triangulation(TopoDS::Face(explorer.Current()), location);
      if (triangulation.IsNull()) continue;
      nodes += triangulation->NbNodes();
      triangles += triangulation->NbTriangles();
      faces++;
    }
    result->vertices.resize(nodes * 3);
    result->normals.resize(nodes * 3);
    result->triangles.resize(triangles * 3);
    result->face_groups.resize(faces * 3);
    size_t vertexOffset = 0, triangleOffset = 0, groupOffset = 0;
    for (TopExp_Explorer explorer(shape, TopAbs_FACE); explorer.More(); explorer.Next()) {
      const TopoDS_Face& face = TopoDS::Face(explorer.Current());
      TopLoc_Location location;
      Handle(Poly_Triangulation) triangulation = BRep_Tool::Triangulation(face, location);
      if (triangulation.IsNull()) continue;
      const gp_Trsf& transformation = location.Transformation();
      const int nodeCount = triangulation->NbNodes(), triangleCount = triangulation->NbTriangles();
      for (int index = 1; index <= nodeCount; index++) {
        const gp_Pnt p = triangulation->Node(index).Transformed(transformation);
        const size_t base = (vertexOffset + index - 1) * 3;
        result->vertices[base] = static_cast<float>(p.X());
        result->vertices[base + 1] = static_cast<float>(p.Y());
        result->vertices[base + 2] = static_cast<float>(p.Z());
      }
      const bool reversed = face.Orientation() == TopAbs_REVERSED;
      TopoDS_Face forward = TopoDS::Face(face.Oriented(TopAbs_FORWARD));
      forward.Location(TopLoc_Location());
      TopLoc_Location surfaceLocation;
      if (!BRep_Tool::Surface(forward, surfaceLocation).IsNull()) {
        BRepAdaptor_Surface adaptor(forward, false);
        BRepLProp_SLProps properties(adaptor, 1, 1e-12);
        for (int index = 1; index <= nodeCount; index++) {
          gp_Dir normal(0, 0, 1);
          if (triangulation->HasUVNodes()) {
            const gp_Pnt2d uv = triangulation->UVNode(index);
            properties.SetParameters(uv.X(), uv.Y());
            if (properties.IsNormalDefined()) normal = properties.Normal();
          }
          normal.Transform(transformation);
          if (reversed) normal.Reverse();
          const size_t base = (vertexOffset + index - 1) * 3;
          result->normals[base] = static_cast<float>(normal.X());
          result->normals[base + 1] = static_cast<float>(normal.Y());
          result->normals[base + 2] = static_cast<float>(normal.Z());
        }
      } else {
        for (int index = 1; index <= nodeCount; index++) {
          const size_t base = (vertexOffset + index - 1) * 3;
          result->normals[base + 2] = 1.0f;
        }
      }
      const bool mirrored = transformation.VectorialPart().Determinant() < 0.0;
      const size_t start = triangleOffset;
      for (int index = 1; index <= triangleCount; index++) {
        int a, b, c;
        triangulation->Triangle(index).Get(a, b, c);
        if (reversed ^ mirrored) std::swap(b, c);
        result->triangles[triangleOffset] = static_cast<uint32_t>(a - 1 + vertexOffset);
        result->triangles[triangleOffset + 1] = static_cast<uint32_t>(b - 1 + vertexOffset);
        result->triangles[triangleOffset + 2] = static_cast<uint32_t>(c - 1 + vertexOffset);
        triangleOffset += 3;
      }
      result->face_groups[groupOffset] = static_cast<int32_t>(start);
      result->face_groups[groupOffset + 1] = static_cast<int32_t>(triangleOffset - start);
      result->face_groups[groupOffset + 2] = static_cast<int32_t>(std::hash<TopoDS_Shape>{}(face) & 0x7fffffff);
      groupOffset += 3;
      vertexOffset += nodeCount;
    }
    return result;
  });
}

const float* fo_mesh_vertices(const fo_mesh* mesh, size_t* len) { *len = mesh->vertices.size(); return mesh->vertices.data(); }
const float* fo_mesh_normals(const fo_mesh* mesh, size_t* len) { *len = mesh->normals.size(); return mesh->normals.data(); }
const uint32_t* fo_mesh_triangles(const fo_mesh* mesh, size_t* len) { *len = mesh->triangles.size(); return mesh->triangles.data(); }
const int32_t* fo_mesh_face_groups(const fo_mesh* mesh, size_t* len) { *len = mesh->face_groups.size(); return mesh->face_groups.data(); }
void fo_mesh_free(fo_mesh* mesh) { delete mesh; }

int fo_step_write(const fo_shape* shape, fo_bytes* out) {
  return guarded(1, "STEP write", [&] {
    Interface_Static::SetIVal("write.step.schema", 5);
    STEPControl_Writer writer;
    if (writer.Transfer(shape->shape, STEPControl_AsIs, true) != IFSelect_RetDone) throw std::runtime_error("transfer failed");
    std::ostringstream stream;
    if (writer.WriteStream(stream) != IFSelect_RetDone) throw std::runtime_error("write failed");
    const std::string text = stream.str();
    out->len = text.size();
    out->data = static_cast<uint8_t*>(std::malloc(text.size()));
    if (!out->data && text.size()) throw std::bad_alloc();
    std::memcpy(out->data, text.data(), text.size());
    return 0;
  });
}

void fo_bytes_free(fo_bytes* bytes) {
  std::free(bytes->data);
  bytes->data = nullptr;
  bytes->len = 0;
}

fo_shape* fo_step_read(const uint8_t* data, size_t len) {
  return guarded<fo_shape*>(nullptr, "STEP read", [&] {
    std::istringstream stream(std::string(reinterpret_cast<const char*>(data), len));
    STEPControl_Reader reader;
    if (reader.ReadStream("bench.step", stream) != IFSelect_RetDone) throw std::runtime_error("read failed");
    reader.SetSystemLengthUnit(1);
    if (!reader.TransferRoots()) throw std::runtime_error("no transferable roots");
    return wrap(reader.OneShape(), "STEP read");
  });
}

}  // extern "C"
