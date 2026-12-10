/* Thin C facade over Open CASCADE Technology (OCCT) for the Idea Foundry native core.
 *
 * Stage 0 holds only what the benchmark needs. The facade is a plain C ABI on purpose (docs/NATIVE.md, "Why a C ABI"):
 * shapes cross it as opaque, owned handles; nothing C++ (exceptions, templates, std types) crosses it. Every function that can
 * fail returns NULL or a nonzero status and leaves a message for fo_last_error() on the calling thread. OCCT exceptions never
 * escape. All handles returned by fo_* are owned by the caller and released with the matching fo_*_free.
 */
#ifndef FOUNDRY_OCCT_H
#define FOUNDRY_OCCT_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct fo_shape fo_shape;
typedef struct fo_mesh fo_mesh;

/* Topology kinds, the values of TopAbs_ShapeEnum. */
enum { FO_COMPOUND = 0, FO_COMPSOLID = 1, FO_SOLID = 2, FO_SHELL = 3, FO_FACE = 4, FO_WIRE = 5, FO_EDGE = 6, FO_VERTEX = 7 };
enum { FO_CUT = 0, FO_FUSE = 1, FO_COMMON = 2 };

typedef struct fo_boolean_options {
  int non_destructive; /* SetNonDestructive(true) */
  int glue_full;       /* SetGlue(BOPAlgo_GlueFull) */
  double fuzzy;        /* SetFuzzyValue when > 0 */
  int simplify;        /* SimplifyResult(true, true, 0.001) after Build */
} fo_boolean_options;

typedef struct fo_metrics {
  double volume;
  double area;
  size_t solids, faces, edges, vertices;
  int valid; /* BRepCheck_Analyzer(shape, true, false).IsValid() */
} fo_metrics;

typedef struct fo_bytes {
  uint8_t* data;
  size_t len;
} fo_bytes;

/* Library state. */
const char* fo_last_error(void);
const char* fo_occt_version(void);
/* Remove OCCT's default console printers so library messages do not reach stdout. */
void fo_quiet(void);
/* threads > 1: create OCCT's default thread pool with that many threads, launch them all by default and turn on the
 * Boolean parallel mode (BOPAlgo_Options::SetParallelMode), as the app's threaded kernel worker does. Call once, before any
 * other operation. Returns the pool's thread count. */
int fo_configure_threads(int threads);

void fo_shape_free(fo_shape* shape);

/* Construction. Points and directions are double[3]. */
fo_shape* fo_make_box(const double origin[3], const double size[3]);
fo_shape* fo_make_cylinder(double radius, double height, const double origin[3], const double axis[3]);
fo_shape* fo_make_line_edge(const double a[3], const double b[3]);
fo_shape* fo_make_arc_edge(const double a[3], const double middle[3], const double b[3]);
fo_shape* fo_make_wire(const fo_shape* const* edges, size_t count);
fo_shape* fo_make_helix(double pitch, double height, double radius, const double centre[3], const double axis[3], int left);
/* A copy of the shape (geometry copied) moved by v, as BRepBuilderAPI_Transform(shape, trsf, true, false). */
fo_shape* fo_translate(const fo_shape* shape, const double v[3]);

/* Modelling operations. */
fo_shape* fo_boolean(int kind, const fo_shape* const* args, size_t nargs, const fo_shape* const* tools, size_t ntools,
                     const fo_boolean_options* options);
fo_shape* fo_fillet(const fo_shape* shape, const fo_shape* const* edges, size_t count, double radius);
fo_shape* fo_thick_solid(const fo_shape* shape, const fo_shape* const* faces, size_t count, double offset, double tolerance);
fo_shape* fo_pipe_solid(const fo_shape* profile, const fo_shape* spine);
fo_shape* fo_loft(const fo_shape* const* wires, size_t count);

/* Queries. fo_sub_shapes writes up to `capacity` new handles for the unique sub-shapes of `kind`, in TopExp::MapShapes order,
 * and returns how many there are (call with capacity 0 to count). */
size_t fo_sub_shapes(const fo_shape* shape, int kind, fo_shape** out, size_t capacity);
/* Centre of the bounding box (BRepBndLib::Add, not optimal) in out[0..2], its top in out[3]. Returns 0 on success. */
int fo_bbox_centre(const fo_shape* shape, double out[4]);
int fo_is_valid(const fo_shape* shape);
int fo_metrics_of(const fo_shape* shape, fo_metrics* out);

/* Display tessellation as replicad-opencascadejs's ReplicadMeshExtractor makes it: BRepTools::Clean, then
 * BRepMesh_IncrementalMesh(shape, tolerance, false, angular, parallel), then per-face nodes, normals, triangles and face groups
 * copied into flat arrays. */
fo_mesh* fo_mesh_extract(const fo_shape* shape, double tolerance, double angular, int parallel);
const float* fo_mesh_vertices(const fo_mesh* mesh, size_t* len);
const float* fo_mesh_normals(const fo_mesh* mesh, size_t* len);
const uint32_t* fo_mesh_triangles(const fo_mesh* mesh, size_t* len);
const int32_t* fo_mesh_face_groups(const fo_mesh* mesh, size_t* len);
void fo_mesh_free(fo_mesh* mesh);

/* STEP in memory: AP schema 5, Transfer AsIs (replicad blobSTEP) and STEPControl_Reader with SetSystemLengthUnit(1),
 * TransferRoots, OneShape (src/imported-brep.js readSTEP). */
int fo_step_write(const fo_shape* shape, fo_bytes* out);
void fo_bytes_free(fo_bytes* bytes);
fo_shape* fo_step_read(const uint8_t* data, size_t len);

#ifdef __cplusplus
}
#endif

#endif
