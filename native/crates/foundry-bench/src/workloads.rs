//! The stage 0 workloads on native OCCT. Each case mirrors native/bench/workloads.js call for call (same OCCT operations,
//! options, order and edge or face selection) and takes its parameters from native/bench/workloads.json.
use foundry_kernel::{BooleanKind, BooleanOptions, Kind, Metrics, Result, Shape};
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Instant;

pub struct Run {
    pub phases: BTreeMap<String, f64>,
    pub total: f64,
    pub metrics: Option<(Metrics, usize, usize)>,
}

struct Phases {
    times: BTreeMap<String, f64>,
}

impl Phases {
    fn time<T>(&mut self, name: &str, f: impl FnOnce() -> Result<T>) -> Result<T> {
        let start = Instant::now();
        let out = f();
        *self.times.entry(name.to_string()).or_insert(0.0) += start.elapsed().as_secs_f64() * 1000.0;
        out
    }
}

fn num(v: &Value, key: &str) -> f64 {
    v[key].as_f64().unwrap_or_else(|| panic!("workloads.json: {key} is not a number"))
}
fn triple(v: &Value, key: &str) -> [f64; 3] {
    let a = v[key].as_array().unwrap_or_else(|| panic!("workloads.json: {key} is not an array"));
    [a[0].as_f64().unwrap(), a[1].as_f64().unwrap(), a[2].as_f64().unwrap()]
}

/// workloads.js snap: section points on a 1e-9 mm grid, so that libm differences in the last bit of sin and cos cannot
/// change the loft (see docs/NATIVE.md).
fn snap(x: f64) -> f64 {
    (x * 1e9 + 0.5).floor() / 1e9
}

fn grid_centres(plate: [f64; 3], grid: usize) -> (f64, Vec<[f64; 2]>) {
    let pitch = plate[0] / grid as f64;
    let mut out = Vec::new();
    for i in 0..grid {
        for j in 0..grid {
            out.push([(i as f64 + 0.5) * pitch, (j as f64 + 0.5) * plate[1] / grid as f64]);
        }
    }
    (pitch, out)
}

fn hole_tools(c: &Value, grid: usize) -> Result<Vec<Shape>> {
    let plate = triple(c, "plate");
    let (pitch, centres) = grid_centres(plate, grid);
    centres.iter().map(|[x, y]| Shape::make_cylinder(num(c, "hole_radius_of_pitch") * pitch, plate[2] + 2.0, [*x, *y, -1.0], [0.0, 0.0, 1.0])).collect()
}

fn filleted_boss_plate(c: &Value, grid: usize, p: &mut Phases, join: &str, fillet: &str) -> Result<Shape> {
    let plate_size = triple(c, "plate");
    let (pitch, centres) = grid_centres(plate_size, grid);
    let side = num(c, "boss_side_of_pitch") * pitch;
    let top = plate_size[2];
    let eps = 1e-4;
    let plate = Shape::make_box([0.0; 3], plate_size)?;
    let bosses: Vec<Shape> = centres
        .iter()
        .map(|[x, y]| Shape::make_box([x - side / 2.0, y - side / 2.0, top], [side, side, num(c, "boss_height")]))
        .collect::<Result<_>>()?;
    let joined = p.time(join, || Shape::boolean(BooleanKind::Fuse, &[&plate], &bosses.iter().collect::<Vec<_>>(), BooleanOptions::default()))?;
    let mut picked = Vec::new();
    for edge in joined.sub_shapes(Kind::Edge)? {
        let ([x, y, z], _) = edge.bbox_centre()?;
        if z >= top - eps && x > eps && x < plate_size[0] - eps && y > eps && y < plate_size[1] - eps {
            picked.push(edge);
        }
    }
    p.time(fillet, || joined.fillet(&picked.iter().collect::<Vec<_>>(), num(c, "radius")))
}

fn build(id: &str, c: &Value, size: &Value, p: &mut Phases) -> Result<Shape> {
    let size_of = |key: &str| size[key].as_u64().unwrap_or_else(|| panic!("workloads.json: size.{key}")) as usize;
    match id {
        "holes-sequential" => {
            let tools = hole_tools(c, size_of("grid"))?;
            p.time("cut", || {
                let mut shape = Shape::make_box([0.0; 3], triple(c, "plate"))?;
                for tool in &tools {
                    shape = Shape::boolean(BooleanKind::Cut, &[&shape], &[tool], BooleanOptions::default())?;
                }
                Ok(shape)
            })
        }
        "holes-combined" => {
            let tools = hole_tools(c, size_of("grid"))?;
            let plate = Shape::make_box([0.0; 3], triple(c, "plate"))?;
            let options = BooleanOptions { non_destructive: true, ..Default::default() };
            p.time("cut", || Shape::boolean(BooleanKind::Cut, &[&plate], &tools.iter().collect::<Vec<_>>(), options))
        }
        "fillet-bosses" => filleted_boss_plate(c, size_of("grid"), p, "join", "fillet"),
        "shell-filleted" => {
            let body = filleted_boss_plate(c, size_of("grid"), p, "setup-join", "setup-fillet")?;
            let mut bottom = Vec::new();
            for face in body.sub_shapes(Kind::Face)? {
                if face.bbox_centre()?.1 < 1e-4 {
                    bottom.push(face);
                }
            }
            if bottom.len() != 1 {
                return Err(foundry_kernel::Error(format!("expected one bottom face, found {}", bottom.len())));
            }
            p.time("shell", || body.thick_solid(&[&bottom[0]], -num(c, "thickness"), num(c, "offset_tolerance")))
        }
        "thread-external" => {
            let d = &c["thread"];
            let pitch = num(d, "pitch");
            let length = size_of("turns") as f64 * pitch;
            let z0 = -pitch;
            let lo = num(d, "minor") / 2.0;
            let hi = num(d, "major") / 2.0 + 0.04 * pitch;
            let half = |r: f64| pitch / 4.0 + (r - num(d, "pitch_diameter") / 2.0) / 3f64.sqrt();
            let root = num(d, "root_radius");
            let (tangent_r, tangent_z) = (lo + root / 2.0, root * 3f64.sqrt() / 2.0);
            let tool = p.time("sweep", || {
                let a = [tangent_r, 0.0, z0 - tangent_z];
                let b = [hi, 0.0, z0 - half(hi)];
                let cc = [hi, 0.0, z0 + half(hi)];
                let e = [tangent_r, 0.0, z0 + tangent_z];
                let edges = [Shape::line(a, b)?, Shape::line(b, cc)?, Shape::line(cc, e)?, Shape::arc(e, [lo, 0.0, z0], a)?];
                let profile = Shape::wire(&edges.iter().collect::<Vec<_>>())?;
                let spine = Shape::helix(pitch, pitch, num(d, "pitch_diameter") / 2.0, [0.0, 0.0, z0], [0.0, 0.0, 1.0], false)?;
                Shape::pipe_solid(&profile, &spine)
            })?;
            let compound = p.time("fuse-turns", || {
                let count = (length / pitch).ceil() as usize + 2;
                let turns: Vec<Shape> = (0..count).map(|turn| tool.translated([0.0, 0.0, turn as f64 * pitch])).collect::<Result<_>>()?;
                let options = BooleanOptions { non_destructive: true, glue_full: true, fuzzy: pitch * 1e-5, simplify: false };
                Shape::boolean(BooleanKind::Fuse, &[&turns[0]], &turns[1..].iter().collect::<Vec<_>>(), options)
            })?;
            let no_simplify = BooleanOptions { simplify: false, ..Default::default() };
            let clipped = p.time("clip", || {
                let clip = Shape::make_cylinder(num(d, "major") / 2.0 + 0.1 * pitch, length, [0.0; 3], [0.0, 0.0, 1.0])?;
                Shape::boolean(BooleanKind::Common, &[&compound], &[&clip], no_simplify)
            })?;
            let blank = Shape::make_cylinder(num(d, "major") / 2.0, length + num(c, "blank_extra_length"), [0.0; 3], [0.0, 0.0, 1.0])?;
            let result = p.time("cut", || Shape::boolean(BooleanKind::Cut, &[&blank], &[&clipped], no_simplify))?;
            p.time("check", || if result.is_valid() { Ok(()) } else { Err(foundry_kernel::Error("thread result is not valid".into())) })?;
            Ok(result)
        }
        "loft-twisted" => p.time("loft", || {
            let sides = num(c, "polygon_sides") as usize;
            let mut wires = Vec::new();
            for i in 0..size_of("sections") {
                let fi = i as f64;
                let r = num(c, "base_radius") + num(c, "amplitude") * fi.sin();
                let turn = num(c, "twist_degrees") * std::f64::consts::PI / 180.0 * fi;
                let z = num(c, "spacing") * fi;
                let pts: Vec<[f64; 3]> = (0..sides)
                    .map(|k| {
                        let a = turn + 2.0 * std::f64::consts::PI * k as f64 / sides as f64;
                        [snap(r * a.cos()), snap(r * a.sin()), z]
                    })
                    .collect();
                let edges: Vec<Shape> = (0..sides).map(|k| Shape::line(pts[k], pts[(k + 1) % sides])).collect::<Result<_>>()?;
                wires.push(Shape::wire(&edges.iter().collect::<Vec<_>>())?);
            }
            Shape::loft(&wires.iter().collect::<Vec<_>>())
        }),
        "step-roundtrip" => {
            let body = filleted_boss_plate(c, size_of("grid"), p, "setup-join", "setup-fillet")?;
            let bytes = p.time("write", || body.step_write())?;
            p.time("read", || Shape::step_read(&bytes))
        }
        other => Err(foundry_kernel::Error(format!("unknown case {other}"))),
    }
}

/// workloads.js meshOptions.
fn mesh_options(definition: &Value, c: &Value) -> (f64, f64) {
    let display = &definition["display_mesh"];
    let angular = num(display, "angular_tolerance");
    if c["id"] == "thread-external" {
        ((num(&c["thread"], "pitch") / 64.0).min(0.05), angular)
    } else {
        (num(display, "tolerance"), angular)
    }
}

pub fn run_case(definition: &Value, case_id: &str, size_name: &str, parallel: bool, measure: bool) -> Result<Run> {
    let c = definition["cases"].as_array().and_then(|cases| cases.iter().find(|c| c["id"] == case_id));
    let c = c.ok_or_else(|| foundry_kernel::Error(format!("unknown case {case_id}")))?;
    let size = &c["sizes"][size_name];
    if size.is_null() {
        return Err(foundry_kernel::Error(format!("unknown size {size_name} for {case_id}")));
    }
    let mut p = Phases { times: BTreeMap::new() };
    let shape = build(case_id, c, size, &mut p)?;
    let (tolerance, angular) = mesh_options(definition, c);
    let mesh = p.time("mesh", || shape.mesh(tolerance, angular, parallel))?;
    let total = p.times.iter().filter(|(name, _)| !name.starts_with("setup")).map(|(_, ms)| ms).sum();
    let metrics = if measure { Some((shape.metrics()?, mesh.vertices.len() / 3, mesh.triangles.len() / 3)) } else { None };
    Ok(Run { phases: p.times, total, metrics })
}
