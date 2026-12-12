use pyo3::prelude::*;

mod dsp;
mod subtitle;

#[pyfunction]
fn version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

#[pyfunction]
fn capabilities() -> Vec<&'static str> {
    vec![
        "subtitle_raster",
        "stft",
        "istft",
        "spectral_dialogue",
        "speech_signal_stats",
        "voiced_frames",
        "ltas",
        "color_histogram",
    ]
}

#[pymodule]
fn gen_mstudio_native(m: &Bound<'_, PyModule>) -> PyResult<()> {
    m.add_function(wrap_pyfunction!(version, m)?)?;
    m.add_function(wrap_pyfunction!(capabilities, m)?)?;

    // Phase 1: Subtitle & Overlay Rasterizer
    m.add_function(wrap_pyfunction!(subtitle::render_subtitle_track, m)?)?;

    // Phase 2: Audio DSP & Color Histogram
    m.add_function(wrap_pyfunction!(dsp::stft_f32, m)?)?;
    m.add_function(wrap_pyfunction!(dsp::istft_f32, m)?)?;
    m.add_function(wrap_pyfunction!(dsp::spectral_dialogue_f32, m)?)?;
    m.add_function(wrap_pyfunction!(dsp::speech_signal_stats_f32, m)?)?;
    m.add_function(wrap_pyfunction!(dsp::voiced_frames_f32, m)?)?;
    m.add_function(wrap_pyfunction!(dsp::ltas_f32, m)?)?;
    m.add_function(wrap_pyfunction!(dsp::color_histogram_rgb, m)?)?;

    Ok(())
}
