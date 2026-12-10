//! Idea Foundry native core, stage 0: a safe Rust layer over the thin C facade on OCCT (`cpp/foundry_occt.h`).
//!
//! Only what the stage 0 benchmark needs is here. Shapes are owned handles freed on drop; every fallible call returns
//! `Result<_, Error>` with OCCT's message. See docs/NATIVE.md for the plan this crate is the seed of.
use std::ffi::CStr;
use std::fmt;
use std::os::raw::{c_char, c_double, c_int};

mod ffi {
    use super::*;

    #[repr(C)]
    pub struct FoShape {
        _private: [u8; 0],
    }
    #[repr(C)]
    pub struct FoMesh {
        _private: [u8; 0],
    }
    #[repr(C)]
    pub struct BooleanOptions {
        pub non_destructive: c_int,
        pub glue_full: c_int,
        pub fuzzy: c_double,
        pub simplify: c_int,
    }
    #[repr(C)]
    #[derive(Default)]
    pub struct Metrics {
        pub volume: c_double,
        pub area: c_double,
        pub solids: usize,
        pub faces: usize,
        pub edges: usize,
        pub vertices: usize,
        pub valid: c_int,
    }
    #[repr(C)]
    pub struct Bytes {
        pub data: *mut u8,
        pub len: usize,
    }

    extern "C" {
        pub fn fo_last_error() -> *const c_char;
        pub fn fo_occt_version() -> *const c_char;
        pub fn fo_quiet();
        pub fn fo_configure_threads(threads: c_int) -> c_int;
        pub fn fo_shape_free(shape: *mut FoShape);
        pub fn fo_make_box(origin: *const c_double, size: *const c_double) -> *mut FoShape;
        pub fn fo_make_cylinder(radius: c_double, height: c_double, origin: *const c_double, axis: *const c_double) -> *mut FoShape;
        pub fn fo_make_line_edge(a: *const c_double, b: *const c_double) -> *mut FoShape;
        pub fn fo_make_arc_edge(a: *const c_double, m: *const c_double, b: *const c_double) -> *mut FoShape;
        pub fn fo_make_wire(edges: *const *const FoShape, count: usize) -> *mut FoShape;
        pub fn fo_make_helix(pitch: c_double, height: c_double, radius: c_double, centre: *const c_double, axis: *const c_double, left: c_int) -> *mut FoShape;
        pub fn fo_translate(shape: *const FoShape, v: *const c_double) -> *mut FoShape;
        pub fn fo_boolean(kind: c_int, args: *const *const FoShape, nargs: usize, tools: *const *const FoShape, ntools: usize, options: *const BooleanOptions) -> *mut FoShape;
        pub fn fo_fillet(shape: *const FoShape, edges: *const *const FoShape, count: usize, radius: c_double) -> *mut FoShape;
        pub fn fo_thick_solid(shape: *const FoShape, faces: *const *const FoShape, count: usize, offset: c_double, tolerance: c_double) -> *mut FoShape;
        pub fn fo_pipe_solid(profile: *const FoShape, spine: *const FoShape) -> *mut FoShape;
        pub fn fo_loft(wires: *const *const FoShape, count: usize) -> *mut FoShape;
        pub fn fo_sub_shapes(shape: *const FoShape, kind: c_int, out: *mut *mut FoShape, capacity: usize) -> usize;
        pub fn fo_bbox_centre(shape: *const FoShape, out: *mut c_double) -> c_int;
        pub fn fo_is_valid(shape: *const FoShape) -> c_int;
        pub fn fo_metrics_of(shape: *const FoShape, out: *mut Metrics) -> c_int;
        pub fn fo_mesh_extract(shape: *const FoShape, tolerance: c_double, angular: c_double, parallel: c_int) -> *mut FoMesh;
        pub fn fo_mesh_vertices(mesh: *const FoMesh, len: *mut usize) -> *const f32;
        pub fn fo_mesh_normals(mesh: *const FoMesh, len: *mut usize) -> *const f32;
        pub fn fo_mesh_triangles(mesh: *const FoMesh, len: *mut usize) -> *const u32;
        pub fn fo_mesh_face_groups(mesh: *const FoMesh, len: *mut usize) -> *const i32;
        pub fn fo_mesh_free(mesh: *mut FoMesh);
        pub fn fo_step_write(shape: *const FoShape, out: *mut Bytes) -> c_int;
        pub fn fo_bytes_free(bytes: *mut Bytes);
        pub fn fo_step_read(data: *const u8, len: usize) -> *mut FoShape;
    }
}

/// An OCCT failure, with the message the facade recorded.
#[derive(Debug, Clone)]
pub struct Error(pub String);

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}
impl std::error::Error for Error {}

pub type Result<T> = std::result::Result<T, Error>;

fn last_error() -> Error {
    // SAFETY: fo_last_error returns a valid NUL-terminated thread-local string.
    let text = unsafe { CStr::from_ptr(ffi::fo_last_error()) }.to_string_lossy().into_owned();
    Error(if text.is_empty() { "OCCT operation failed".into() } else { text })
}

fn owned(ptr: *mut ffi::FoShape) -> Result<Shape> {
    if ptr.is_null() { Err(last_error()) } else { Ok(Shape(ptr)) }
}

/// The OCCT version the facade was compiled against.
pub fn occt_version() -> String {
    // SAFETY: static string.
    unsafe { CStr::from_ptr(ffi::fo_occt_version()) }.to_string_lossy().into_owned()
}

/// Keep OCCT's messages off stdout.
pub fn quiet() {
    unsafe { ffi::fo_quiet() }
}

/// With `threads > 1`, OCCT's default thread pool gets that many threads and Booleans run in parallel mode. Returns the
/// pool's thread count (1 when single-threaded).
pub fn configure_threads(threads: usize) -> Result<usize> {
    let n = unsafe { ffi::fo_configure_threads(threads as c_int) };
    if n < 1 { Err(last_error()) } else { Ok(n as usize) }
}

/// Topology kinds (TopAbs_ShapeEnum).
#[derive(Clone, Copy, Debug)]
pub enum Kind {
    Solid = 2,
    Face = 4,
    Edge = 6,
    Vertex = 7,
}

#[derive(Clone, Copy, Debug)]
pub enum BooleanKind {
    Cut = 0,
    Fuse = 1,
    Common = 2,
}

/// Options of one Boolean, as the app sets them (everything else OCCT's default).
#[derive(Clone, Copy, Debug)]
pub struct BooleanOptions {
    pub non_destructive: bool,
    pub glue_full: bool,
    pub fuzzy: f64,
    pub simplify: bool,
}

impl Default for BooleanOptions {
    fn default() -> Self {
        BooleanOptions { non_destructive: false, glue_full: false, fuzzy: 0.0, simplify: true }
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Metrics {
    pub volume: f64,
    pub area: f64,
    pub solids: usize,
    pub faces: usize,
    pub edges: usize,
    pub vertices: usize,
    pub valid: bool,
}

/// Display triangles as the app's mesh extractor produces them.
pub struct Mesh {
    pub vertices: Vec<f32>,
    pub normals: Vec<f32>,
    pub triangles: Vec<u32>,
    pub face_groups: Vec<i32>,
}

/// An owned OCCT shape (a TopoDS_Shape behind the facade).
pub struct Shape(*mut ffi::FoShape);

impl Drop for Shape {
    fn drop(&mut self) {
        unsafe { ffi::fo_shape_free(self.0) }
    }
}

fn ptrs(shapes: &[&Shape]) -> Vec<*const ffi::FoShape> {
    shapes.iter().map(|s| s.0 as *const ffi::FoShape).collect()
}

impl Shape {
    pub fn make_box(origin: [f64; 3], size: [f64; 3]) -> Result<Shape> {
        owned(unsafe { ffi::fo_make_box(origin.as_ptr(), size.as_ptr()) })
    }
    pub fn make_cylinder(radius: f64, height: f64, origin: [f64; 3], axis: [f64; 3]) -> Result<Shape> {
        owned(unsafe { ffi::fo_make_cylinder(radius, height, origin.as_ptr(), axis.as_ptr()) })
    }
    pub fn line(a: [f64; 3], b: [f64; 3]) -> Result<Shape> {
        owned(unsafe { ffi::fo_make_line_edge(a.as_ptr(), b.as_ptr()) })
    }
    pub fn arc(a: [f64; 3], middle: [f64; 3], b: [f64; 3]) -> Result<Shape> {
        owned(unsafe { ffi::fo_make_arc_edge(a.as_ptr(), middle.as_ptr(), b.as_ptr()) })
    }
    pub fn wire(edges: &[&Shape]) -> Result<Shape> {
        let p = ptrs(edges);
        owned(unsafe { ffi::fo_make_wire(p.as_ptr(), p.len()) })
    }
    pub fn helix(pitch: f64, height: f64, radius: f64, centre: [f64; 3], axis: [f64; 3], left: bool) -> Result<Shape> {
        owned(unsafe { ffi::fo_make_helix(pitch, height, radius, centre.as_ptr(), axis.as_ptr(), left as c_int) })
    }
    pub fn translated(&self, v: [f64; 3]) -> Result<Shape> {
        owned(unsafe { ffi::fo_translate(self.0, v.as_ptr()) })
    }
    pub fn boolean(kind: BooleanKind, args: &[&Shape], tools: &[&Shape], options: BooleanOptions) -> Result<Shape> {
        let (a, t) = (ptrs(args), ptrs(tools));
        let o = ffi::BooleanOptions {
            non_destructive: options.non_destructive as c_int,
            glue_full: options.glue_full as c_int,
            fuzzy: options.fuzzy,
            simplify: options.simplify as c_int,
        };
        owned(unsafe { ffi::fo_boolean(kind as c_int, a.as_ptr(), a.len(), t.as_ptr(), t.len(), &o) })
    }
    pub fn fillet(&self, edges: &[&Shape], radius: f64) -> Result<Shape> {
        let p = ptrs(edges);
        owned(unsafe { ffi::fo_fillet(self.0, p.as_ptr(), p.len(), radius) })
    }
    pub fn thick_solid(&self, removed: &[&Shape], offset: f64, tolerance: f64) -> Result<Shape> {
        let p = ptrs(removed);
        owned(unsafe { ffi::fo_thick_solid(self.0, p.as_ptr(), p.len(), offset, tolerance) })
    }
    pub fn pipe_solid(profile: &Shape, spine: &Shape) -> Result<Shape> {
        owned(unsafe { ffi::fo_pipe_solid(profile.0, spine.0) })
    }
    pub fn loft(wires: &[&Shape]) -> Result<Shape> {
        let p = ptrs(wires);
        owned(unsafe { ffi::fo_loft(p.as_ptr(), p.len()) })
    }
    /// Unique sub-shapes of one kind, in TopExp::MapShapes order.
    pub fn sub_shapes(&self, kind: Kind) -> Result<Vec<Shape>> {
        let count = unsafe { ffi::fo_sub_shapes(self.0, kind as c_int, std::ptr::null_mut(), 0) };
        let mut raw: Vec<*mut ffi::FoShape> = vec![std::ptr::null_mut(); count];
        let written = unsafe { ffi::fo_sub_shapes(self.0, kind as c_int, raw.as_mut_ptr(), count) };
        let shapes: Vec<Shape> = raw.into_iter().filter(|p| !p.is_null()).map(Shape).collect();
        if written != count || shapes.len() != count { Err(last_error()) } else { Ok(shapes) }
    }
    /// Centre of the bounding box, and its top (z max).
    pub fn bbox_centre(&self) -> Result<([f64; 3], f64)> {
        let mut out = [0.0; 4];
        if unsafe { ffi::fo_bbox_centre(self.0, out.as_mut_ptr()) } != 0 {
            return Err(last_error());
        }
        Ok(([out[0], out[1], out[2]], out[3]))
    }
    pub fn is_valid(&self) -> bool {
        unsafe { ffi::fo_is_valid(self.0) != 0 }
    }
    pub fn metrics(&self) -> Result<Metrics> {
        let mut m = ffi::Metrics::default();
        if unsafe { ffi::fo_metrics_of(self.0, &mut m) } != 0 {
            return Err(last_error());
        }
        Ok(Metrics { volume: m.volume, area: m.area, solids: m.solids, faces: m.faces, edges: m.edges, vertices: m.vertices, valid: m.valid != 0 })
    }
    /// Display tessellation, copied out of the facade like the app copies it out of the WebAssembly heap.
    pub fn mesh(&self, tolerance: f64, angular: f64, parallel: bool) -> Result<Mesh> {
        let raw = unsafe { ffi::fo_mesh_extract(self.0, tolerance, angular, parallel as c_int) };
        if raw.is_null() {
            return Err(last_error());
        }
        unsafe fn copy<T: Copy>(ptr: *const T, len: usize) -> Vec<T> {
            if len == 0 { Vec::new() } else { std::slice::from_raw_parts(ptr, len).to_vec() }
        }
        let mut len = 0usize;
        let mesh = unsafe {
            let vertices = copy(ffi::fo_mesh_vertices(raw, &mut len), len);
            let normals = copy(ffi::fo_mesh_normals(raw, &mut len), len);
            let triangles = copy(ffi::fo_mesh_triangles(raw, &mut len), len);
            let face_groups = copy(ffi::fo_mesh_face_groups(raw, &mut len), len);
            ffi::fo_mesh_free(raw);
            Mesh { vertices, normals, triangles, face_groups }
        };
        Ok(mesh)
    }
    pub fn step_write(&self) -> Result<Vec<u8>> {
        let mut bytes = ffi::Bytes { data: std::ptr::null_mut(), len: 0 };
        if unsafe { ffi::fo_step_write(self.0, &mut bytes) } != 0 {
            return Err(last_error());
        }
        let out = if bytes.len == 0 { Vec::new() } else { unsafe { std::slice::from_raw_parts(bytes.data, bytes.len) }.to_vec() };
        unsafe { ffi::fo_bytes_free(&mut bytes) };
        Ok(out)
    }
    pub fn step_read(data: &[u8]) -> Result<Shape> {
        owned(unsafe { ffi::fo_step_read(data.as_ptr(), data.len()) })
    }
}
