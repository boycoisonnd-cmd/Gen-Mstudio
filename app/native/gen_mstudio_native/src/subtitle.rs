use std::collections::{HashMap, HashSet};
use std::fs::{self, File};
use std::io::BufWriter;
use std::path::Path;
use std::sync::Arc;

use cosmic_text::{
    fontdb, Align, Attrs, Buffer, Family, FontSystem, Metrics, Shaping, SwashCache, SwashContent,
    Wrap,
};
use pyo3::exceptions::PyRuntimeError;
use pyo3::prelude::*;
use pyo3::types::PyDict;
use rayon::prelude::*;
use tiny_skia::{Color, FillRule, Paint, PathBuilder, Pixmap, Transform};

#[derive(Clone, Debug)]
struct SubtitleEvent {
    start: f64,
    end: f64,
    text: String,
    style: String,
    x: Option<f64>,
    y: Option<f64>,
    size: f32,
    align: i32,
    background: bool,
    font_path: Option<String>,
}

struct FontBundle {
    /// Loaded font file bytes in deterministic order.
    binaries: Vec<Arc<Vec<u8>>>,
    /// Map from `font_path` -> primary font family name in `fontdb`.
    family_by_path: HashMap<String, String>,
    /// Whether any event needs system font fallback.
    load_system_fonts: bool,
}

impl FontBundle {
    fn from_events(events: &[SubtitleEvent]) -> Self {
        let mut unique_paths: Vec<String> = Vec::new();
        let mut seen_paths: HashSet<String> = HashSet::new();
        let mut load_system_fonts = false;

        for ev in events {
            match &ev.font_path {
                Some(p) if !p.is_empty() => {
                    if seen_paths.insert(p.clone()) {
                        unique_paths.push(p.clone());
                    }
                }
                _ => {
                    load_system_fonts = true;
                }
            }
        }

        let mut binaries: Vec<Arc<Vec<u8>>> = Vec::new();
        let mut family_by_path: HashMap<String, String> = HashMap::new();
        let mut probe_db = fontdb::Database::new();

        for path in unique_paths {
            match fs::read(&path) {
                Ok(bytes) => {
                    let arc = Arc::new(bytes);
                    let before_ids: HashSet<fontdb::ID> =
                        probe_db.faces().map(|f| f.id).collect();
                    probe_db.load_font_source(fontdb::Source::Binary(arc.clone()));
                    let mut chosen_family: Option<String> = None;
                    for face in probe_db.faces() {
                        if !before_ids.contains(&face.id) {
                            if let Some((fam, _)) = face.families.first() {
                                chosen_family = Some(fam.clone());
                                break;
                            }
                        }
                    }
                    if let Some(fam) = chosen_family {
                        family_by_path.insert(path, fam);
                        binaries.push(arc);
                    } else {
                        load_system_fonts = true;
                    }
                }
                Err(_) => {
                    load_system_fonts = true;
                }
            }
        }

        if binaries.is_empty() {
            load_system_fonts = true;
        }

        Self {
            binaries,
            family_by_path,
            load_system_fonts,
        }
    }

    fn build_font_system(&self) -> FontSystem {
        let mut db = fontdb::Database::new();
        for bin in &self.binaries {
            db.load_font_source(fontdb::Source::Binary(bin.clone()));
        }
        if self.load_system_fonts {
            db.load_system_fonts();
        }
        FontSystem::new_with_locale_and_db("en-US".to_string(), db)
    }
}

#[inline]
fn f64_key(v: f64) -> u64 {
    if v == 0.0 {
        0.0f64.to_bits()
    } else {
        v.to_bits()
    }
}

fn build_rounded_rect_path(x: f32, y: f32, w: f32, h: f32, r: f32) -> Option<tiny_skia::Path> {
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let r = r.max(0.0).min(w * 0.5).min(h * 0.5);
    let mut pb = PathBuilder::new();
    if r <= 0.001 {
        pb.move_to(x, y);
        pb.line_to(x + w, y);
        pb.line_to(x + w, y + h);
        pb.line_to(x, y + h);
        pb.close();
        return pb.finish();
    }
    // Cubic Bezier approximation of quarter circle
    let k = 0.552_284_75_f32 * r;
    let x1 = x + w;
    let y1 = y + h;

    pb.move_to(x + r, y);
    pb.line_to(x1 - r, y);
    pb.cubic_to(x1 - r + k, y, x1, y + r - k, x1, y + r);
    pb.line_to(x1, y1 - r);
    pb.cubic_to(x1, y1 - r + k, x1 - r + k, y1, x1 - r, y1);
    pb.line_to(x + r, y1);
    pb.cubic_to(x + r - k, y1, x, y1 - r + k, x, y1 - r);
    pb.line_to(x, y + r);
    pb.cubic_to(x, y + r - k, x + r - k, y, x + r, y);
    pb.close();
    pb.finish()
}

#[inline]
fn blend_premul_pixel(dst: &mut [u8], sr: u8, sg: u8, sb: u8, sa: u8) {
    if sa == 0 {
        return;
    }
    if sa == 255 {
        dst[0] = sr;
        dst[1] = sg;
        dst[2] = sb;
        dst[3] = 255;
        return;
    }
    let sa_u = sa as u32;
    let inv_sa = 255 - sa_u;
    let sr_p = (sr as u32 * sa_u + 127) / 255;
    let sg_p = (sg as u32 * sa_u + 127) / 255;
    let sb_p = (sb as u32 * sa_u + 127) / 255;

    let out_r = (sr_p + (dst[0] as u32 * inv_sa + 127) / 255).min(255) as u8;
    let out_g = (sg_p + (dst[1] as u32 * inv_sa + 127) / 255).min(255) as u8;
    let out_b = (sb_p + (dst[2] as u32 * inv_sa + 127) / 255).min(255) as u8;
    let out_a = (sa_u + (dst[3] as u32 * inv_sa + 127) / 255).min(255) as u8;

    dst[0] = out_r.min(out_a);
    dst[1] = out_g.min(out_a);
    dst[2] = out_b.min(out_a);
    dst[3] = out_a;
}

fn unpremultiply_into(src_premul: &[u8], dst_straight: &mut Vec<u8>) {
    dst_straight.resize(src_premul.len(), 0);
    for (s, d) in src_premul.chunks_exact(4).zip(dst_straight.chunks_exact_mut(4)) {
        let a = s[3];
        if a == 0 {
            d[0] = 0;
            d[1] = 0;
            d[2] = 0;
            d[3] = 0;
        } else if a == 255 {
            d[0] = s[0];
            d[1] = s[1];
            d[2] = s[2];
            d[3] = 255;
        } else {
            let a_u = a as u32;
            let half = a_u / 2;
            d[0] = ((s[0] as u32 * 255 + half) / a_u).min(255) as u8;
            d[1] = ((s[1] as u32 * 255 + half) / a_u).min(255) as u8;
            d[2] = ((s[2] as u32 * 255 + half) / a_u).min(255) as u8;
            d[3] = a;
        }
    }
}

fn encode_png_fast(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity((width * height / 8) as usize + 1024);
    {
        let mut encoder = png::Encoder::new(&mut out, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);
        encoder.set_filter(png::FilterType::Sub);
        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG header error: {e}"))?;
        writer
            .write_image_data(rgba)
            .map_err(|e| format!("PNG write error: {e}"))?;
    }
    Ok(out)
}

fn write_png_file(path: &Path, rgba: &[u8], width: u32, height: u32) -> Result<(), String> {
    let file = File::create(path).map_err(|e| format!("Create PNG {} failed: {e}", path.display()))?;
    let mut encoder = png::Encoder::new(BufWriter::with_capacity(64 * 1024, file), width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.set_compression(png::Compression::Fast);
    encoder.set_filter(png::FilterType::Sub);
    let mut writer = encoder
        .write_header()
        .map_err(|e| format!("PNG header {} failed: {e}", path.display()))?;
    writer
        .write_image_data(rgba)
        .map_err(|e| format!("PNG write {} failed: {e}", path.display()))?;
    Ok(())
}

struct RasterGlyph {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
    content: SwashContent,
    data: Vec<u8>,
}

fn draw_event_on_pixmap(
    pixmap: &mut Pixmap,
    event: &SubtitleEvent,
    width: u32,
    height: u32,
    subtitle_style: Option<&str>,
    font_bundle: &FontBundle,
    font_system: &mut FontSystem,
    swash_cache: &mut SwashCache,
) {
    if event.text.trim().is_empty() {
        return;
    }

    let size = event.size.max(8.0);
    let spacing = ((size as i32) / 4).max(2) as f32;
    let line_height = size + spacing;
    let max_width = (width as f32) * 0.9;

    let is_left = event.align == 4 || event.align == 7;
    let ct_align = if is_left { Align::Left } else { Align::Center };

    let family = event
        .font_path
        .as_ref()
        .and_then(|p| font_bundle.family_by_path.get(p))
        .map(|name| Family::Name(name.as_str()))
        .unwrap_or(Family::SansSerif);

    let attrs = Attrs::new().family(family);
    let metrics = Metrics::new(size, line_height);

    let mut buffer = Buffer::new(font_system, metrics);
    buffer.set_wrap(font_system, Wrap::WordOrGlyph);
    buffer.set_size(font_system, Some(max_width), None);
    buffer.set_text(font_system, &event.text, attrs, Shaping::Advanced);
    for line in buffer.lines.iter_mut() {
        line.set_align(Some(ct_align));
    }
    buffer.shape_until_scroll(font_system, false);

    // Measure text block width and height across layout runs
    let mut text_width: f32 = 0.0;
    let mut min_top: f32 = f32::INFINITY;
    let mut max_bottom: f32 = 0.0;
    let mut run_count: usize = 0;

    for run in buffer.layout_runs() {
        run_count += 1;
        if run.line_w > text_width {
            text_width = run.line_w;
        }
        if run.line_top < min_top {
            min_top = run.line_top;
        }
        let bottom = run.line_top + run.line_height;
        if bottom > max_bottom {
            max_bottom = bottom;
        }
    }

    if run_count == 0 {
        return;
    }

    if !min_top.is_finite() {
        min_top = 0.0;
    }
    let text_height = (max_bottom - min_top - spacing * 0.5).max(size);
    let text_width = text_width.max(1.0);

    let x = event.x.unwrap_or(width as f64 / 2.0) as f32;
    let y = event.y.unwrap_or(height as f64 * 0.93) as f32;

    let left = if is_left { x } else { x - text_width / 2.0 };
    let top = if event.align == 7 {
        y
    } else if event.align == 2 {
        y - text_height
    } else {
        y - text_height / 2.0
    };
    let left = left.max(3.0);
    let top = top.max(3.0);

    let is_box = event.background
        || (event.style == "Subtitle" && subtitle_style == Some("box"));

    if is_box {
        let pad = ((size as i32) / 5).max(3) as f32;
        if let Some(path) = build_rounded_rect_path(
            left - pad,
            top - pad,
            text_width + pad * 2.0,
            text_height + pad * 2.0,
            pad,
        ) {
            let mut paint = Paint::default();
            paint.set_color(Color::from_rgba8(8, 12, 20, 200));
            paint.anti_alias = true;
            pixmap.fill_path(&path, &paint, FillRule::Winding, Transform::identity(), None);
        }
    }

    let offset_x = if is_left {
        left
    } else {
        (left + text_width / 2.0) - (max_width / 2.0)
    };
    let offset_y = top - min_top;

    // Collect rasterized glyphs and compute tight bounding box for stroke dilation
    let mut glyphs: Vec<RasterGlyph> = Vec::new();
    let mut bbox_min_x = i32::MAX;
    let mut bbox_min_y = i32::MAX;
    let mut bbox_max_x = i32::MIN;
    let mut bbox_max_y = i32::MIN;

    for run in buffer.layout_runs() {
        for glyph in run.glyphs.iter() {
            let physical = glyph.physical((offset_x, offset_y + run.line_y), 1.0);
            if let Some(image) = swash_cache.get_image(font_system, physical.cache_key) {
                let gw = image.placement.width;
                let gh = image.placement.height;
                if gw == 0 || gh == 0 {
                    continue;
                }
                let gx = physical.x + image.placement.left;
                let gy = physical.y - image.placement.top;
                bbox_min_x = bbox_min_x.min(gx);
                bbox_min_y = bbox_min_y.min(gy);
                bbox_max_x = bbox_max_x.max(gx + gw as i32);
                bbox_max_y = bbox_max_y.max(gy + gh as i32);
                glyphs.push(RasterGlyph {
                    x: gx,
                    y: gy,
                    w: gw,
                    h: gh,
                    content: image.content,
                    data: image.data.clone(),
                });
            }
        }
    }

    if glyphs.is_empty() {
        return;
    }

    let stroke_w = ((size as i32) / 15).max(1);
    let local_x0 = bbox_min_x - stroke_w;
    let local_y0 = bbox_min_y - stroke_w;
    let local_w = (bbox_max_x - bbox_min_x + stroke_w * 2).max(1) as usize;
    let local_h = (bbox_max_y - bbox_min_y + stroke_w * 2).max(1) as usize;

    // 1. Build combined alpha mask for monochrome glyphs in tight local buffer
    let mut alpha_buf = vec![0u8; local_w * local_h];
    let mut color_glyphs: Vec<&RasterGlyph> = Vec::new();

    for g in &glyphs {
        match g.content {
            SwashContent::Mask => {
                let ox = (g.x - local_x0) as usize;
                let oy = (g.y - local_y0) as usize;
                let gw = g.w as usize;
                let gh = g.h as usize;
                for row in 0..gh {
                    let dst_row = (oy + row) * local_w + ox;
                    let src_row = row * gw;
                    for col in 0..gw {
                        let a = g.data[src_row + col];
                        if a > alpha_buf[dst_row + col] {
                            alpha_buf[dst_row + col] = a;
                        }
                    }
                }
            }
            SwashContent::SubpixelMask => {
                let ox = (g.x - local_x0) as usize;
                let oy = (g.y - local_y0) as usize;
                let gw = g.w as usize;
                let gh = g.h as usize;
                for row in 0..gh {
                    let dst_row = (oy + row) * local_w + ox;
                    let src_row = row * gw * 3;
                    for col in 0..gw {
                        let i = src_row + col * 3;
                        let a = ((g.data[i] as u16 + g.data[i + 1] as u16 + g.data[i + 2] as u16)
                            / 3) as u8;
                        if a > alpha_buf[dst_row + col] {
                            alpha_buf[dst_row + col] = a;
                        }
                    }
                }
            }
            SwashContent::Color => {
                color_glyphs.push(g);
            }
        }
    }

    // 2. Build circular stroke disk offsets and dilate alpha_buf -> stroke_buf
    let mut disk: Vec<(i32, i32)> = Vec::new();
    let r2 = stroke_w * stroke_w;
    for dy in -stroke_w..=stroke_w {
        for dx in -stroke_w..=stroke_w {
            if dx * dx + dy * dy <= r2 {
                disk.push((dx, dy));
            }
        }
    }

    let mut stroke_buf = vec![0u8; local_w * local_h];
    for y_idx in 0..local_h {
        let row_off = y_idx * local_w;
        for x_idx in 0..local_w {
            let a = alpha_buf[row_off + x_idx];
            if a == 0 {
                continue;
            }
            let xi = x_idx as i32;
            let yi = y_idx as i32;
            for &(dx, dy) in &disk {
                let nx = xi + dx;
                let ny = yi + dy;
                if nx >= 0 && ny >= 0 && (nx as usize) < local_w && (ny as usize) < local_h {
                    let dst_idx = (ny as usize) * local_w + (nx as usize);
                    if a > stroke_buf[dst_idx] {
                        stroke_buf[dst_idx] = a;
                    }
                }
            }
        }
    }

    // 3. Composite black stroke, then fill color onto pixmap
    let (fill_r, fill_g, fill_b): (u8, u8, u8) =
        if event.style == "Subtitle" && subtitle_style != Some("box") {
            (255, 230, 40)
        } else {
            (255, 255, 255)
        };

    let canvas_w = width as i32;
    let canvas_h = height as i32;
    let pixels = pixmap.data_mut();

    for ly in 0..local_h {
        let cy = local_y0 + ly as i32;
        if cy < 0 || cy >= canvas_h {
            continue;
        }
        let local_row = ly * local_w;
        let canvas_row = (cy as usize) * (width as usize) * 4;
        for lx in 0..local_w {
            let cx = local_x0 + lx as i32;
            if cx < 0 || cx >= canvas_w {
                continue;
            }
            let idx = local_row + lx;
            let sa_stroke = stroke_buf[idx];
            let sa_fill = alpha_buf[idx];
            if sa_stroke == 0 && sa_fill == 0 {
                continue;
            }
            let p_off = canvas_row + (cx as usize) * 4;
            if sa_stroke > 0 {
                blend_premul_pixel(&mut pixels[p_off..p_off + 4], 0, 0, 0, sa_stroke);
            }
            if sa_fill > 0 {
                blend_premul_pixel(
                    &mut pixels[p_off..p_off + 4],
                    fill_r,
                    fill_g,
                    fill_b,
                    sa_fill,
                );
            }
        }
    }

    // 4. Composite any color emoji glyphs directly
    for g in color_glyphs {
        let gw = g.w as usize;
        let gh = g.h as usize;
        for row in 0..gh {
            let cy = g.y + row as i32;
            if cy < 0 || cy >= canvas_h {
                continue;
            }
            let canvas_row = (cy as usize) * (width as usize) * 4;
            let src_row = row * gw * 4;
            for col in 0..gw {
                let cx = g.x + col as i32;
                if cx < 0 || cx >= canvas_w {
                    continue;
                }
                let si = src_row + col * 4;
                let sa = g.data[si + 3];
                if sa == 0 {
                    continue;
                }
                let p_off = canvas_row + (cx as usize) * 4;
                blend_premul_pixel(
                    &mut pixels[p_off..p_off + 4],
                    g.data[si],
                    g.data[si + 1],
                    g.data[si + 2],
                    sa,
                );
            }
        }
    }
}

#[pyfunction]
#[pyo3(signature = (events, changes, width, height, subtitle_style, work_dir))]
pub fn render_subtitle_track(
    py: Python<'_>,
    events: Vec<Bound<'_, PyDict>>,
    changes: Vec<f64>,
    width: u32,
    height: u32,
    subtitle_style: Option<String>,
    work_dir: String,
) -> PyResult<String> {
    if width == 0 || height == 0 {
        return Err(PyRuntimeError::new_err(
            "width and height must be positive",
        ));
    }

    // Extract Python dicts into plain Send+Sync Rust structs while holding the GIL
    let mut parsed_events: Vec<SubtitleEvent> = Vec::with_capacity(events.len());
    for dict in &events {
        let start: f64 = dict
            .get_item("start")?
            .ok_or_else(|| PyRuntimeError::new_err("event missing 'start'"))?
            .extract()?;
        let end: f64 = dict
            .get_item("end")?
            .ok_or_else(|| PyRuntimeError::new_err("event missing 'end'"))?
            .extract()?;
        let text: String = dict
            .get_item("text")?
            .map(|v| v.extract())
            .transpose()?
            .unwrap_or_default();
        let style: String = dict
            .get_item("style")?
            .and_then(|v| if v.is_none() { None } else { Some(v) })
            .map(|v| v.extract())
            .transpose()?
            .unwrap_or_else(|| "Text".to_string());
        let x: Option<f64> = dict
            .get_item("x")?
            .and_then(|v| if v.is_none() { None } else { Some(v) })
            .map(|v| v.extract())
            .transpose()?;
        let y: Option<f64> = dict
            .get_item("y")?
            .and_then(|v| if v.is_none() { None } else { Some(v) })
            .map(|v| v.extract())
            .transpose()?;
        let size_raw: f64 = dict
            .get_item("size")?
            .map(|v| v.extract())
            .transpose()?
            .unwrap_or(24.0);
        let size = (size_raw as i32).max(8) as f32;
        let align: i32 = dict
            .get_item("align")?
            .and_then(|v| if v.is_none() { None } else { Some(v) })
            .map(|v| v.extract())
            .transpose()?
            .unwrap_or(2);
        let background: bool = dict
            .get_item("background")?
            .and_then(|v| if v.is_none() { None } else { Some(v) })
            .map(|v| v.extract())
            .transpose()?
            .unwrap_or(false);
        let font_path: Option<String> = dict
            .get_item("font_path")?
            .and_then(|v| if v.is_none() { None } else { Some(v) })
            .map(|v| v.extract())
            .transpose()?;

        parsed_events.push(SubtitleEvent {
            start,
            end,
            text,
            style,
            x,
            y,
            size,
            align,
            background,
            font_path,
        });
    }

    let result: Result<String, String> = py.allow_threads(move || {
        let work_path = Path::new(&work_dir);
        fs::create_dir_all(work_path)
            .map_err(|e| format!("Failed to create work_dir {}: {e}", work_path.display()))?;

        let concat_path = work_path.join("text-track.txt");
        if changes.len() < 2 {
            fs::write(&concat_path, "\n")
                .map_err(|e| format!("Failed to write {}: {e}", concat_path.display()))?;
            return Ok(concat_path.to_string_lossy().into_owned());
        }

        // Build exact active event lists per interval matching finishing.py
        let mut starts_map: HashMap<u64, Vec<usize>> = HashMap::new();
        let mut ends_map: HashMap<u64, Vec<usize>> = HashMap::new();
        for (idx, ev) in parsed_events.iter().enumerate() {
            starts_map.entry(f64_key(ev.start)).or_default().push(idx);
            ends_map.entry(f64_key(ev.end)).or_default().push(idx);
        }

        let num_frames = changes.len() - 1;
        let mut active: HashSet<usize> = HashSet::new();
        let mut frame_jobs: Vec<(usize, Vec<usize>)> = Vec::with_capacity(num_frames);
        let mut has_empty_frame = false;

        for (n, &start) in changes[..num_frames].iter().enumerate() {
            let key = f64_key(start);
            if let Some(ended) = ends_map.get(&key) {
                for idx in ended {
                    active.remove(idx);
                }
            }
            if let Some(started) = starts_map.get(&key) {
                for &idx in started {
                    active.insert(idx);
                }
            }
            let mut active_sorted: Vec<usize> = active.iter().copied().collect();
            active_sorted.sort_unstable();
            if active_sorted.is_empty() {
                has_empty_frame = true;
            }
            frame_jobs.push((n, active_sorted));
        }

        // Pre-encode a single transparent blank PNG for any empty frames
        let blank_png: Option<Vec<u8>> = if has_empty_frame {
            let zeros = vec![0u8; (width as usize) * (height as usize) * 4];
            Some(encode_png_fast(&zeros, width, height)?)
        } else {
            None
        };

        let font_bundle = FontBundle::from_events(&parsed_events);
        let sub_style_ref = subtitle_style.as_deref();

        // Render frames in parallel across Rayon threads with per-thread FontSystem & SwashCache
        frame_jobs.par_iter().try_for_each_init(
            || {
                let fs = font_bundle.build_font_system();
                let sc = SwashCache::new();
                let straight = Vec::with_capacity((width as usize) * (height as usize) * 4);
                (fs, sc, straight)
            },
            |(font_system, swash_cache, straight_buf), (n, active_indices)| -> Result<(), String> {
                let out_path = work_path.join(format!("text_{n:06}.png"));
                if active_indices.is_empty() {
                    if let Some(ref bytes) = blank_png {
                        fs::write(&out_path, bytes).map_err(|e| {
                            format!("Write blank PNG {} failed: {e}", out_path.display())
                        })?;
                    }
                    return Ok(());
                }

                let mut pixmap = Pixmap::new(width, height)
                    .ok_or_else(|| format!("Failed to allocate {width}x{height} pixmap"))?;

                for &idx in active_indices {
                    draw_event_on_pixmap(
                        &mut pixmap,
                        &parsed_events[idx],
                        width,
                        height,
                        sub_style_ref,
                        &font_bundle,
                        font_system,
                        swash_cache,
                    );
                }

                unpremultiply_into(pixmap.data(), straight_buf);
                write_png_file(&out_path, straight_buf, width, height)?;
                Ok(())
            },
        )?;

        // Write FFmpeg concat demuxer file in exact format
        let mut concat_lines = Vec::with_capacity(num_frames * 2 + 1);
        for n in 0..num_frames {
            let dur = changes[n + 1] - changes[n];
            concat_lines.push(format!("file 'text_{n:06}.png'"));
            concat_lines.push(format!("duration {dur:.8}"));
        }
        concat_lines.push(format!("file 'text_{:06}.png'", num_frames - 1));
        let content = concat_lines.join("\n") + "\n";
        fs::write(&concat_path, content)
            .map_err(|e| format!("Failed to write {}: {e}", concat_path.display()))?;

        Ok(concat_path.to_string_lossy().into_owned())
    });

    result.map_err(PyRuntimeError::new_err)
}
