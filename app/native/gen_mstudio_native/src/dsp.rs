use num_complex::Complex;
use numpy::{Complex64, PyArray1, PyArray2, PyArrayMethods, PyReadonlyArray1, PyReadonlyArray2};
use pyo3::exceptions::PyValueError;
use pyo3::prelude::*;
use rayon::prelude::*;
use realfft::RealFftPlanner;

const DEFAULT_EQ_BANDS: [f64; 19] = [
    100.0, 125.0, 160.0, 200.0, 250.0, 315.0, 400.0, 500.0, 630.0, 800.0, 1000.0, 1250.0, 1600.0,
    2000.0, 2500.0, 3150.0, 4000.0, 5000.0, 6300.0,
];

fn extract_samples_f64(obj: &Bound<'_, PyAny>) -> PyResult<Vec<f64>> {
    if let Ok(arr) = obj.extract::<PyReadonlyArray1<'_, f64>>() {
        if let Ok(slice) = arr.as_slice() {
            return Ok(slice.to_vec());
        }
        return Ok(arr.as_array().iter().copied().collect());
    }
    if let Ok(arr) = obj.extract::<PyReadonlyArray1<'_, f32>>() {
        if let Ok(slice) = arr.as_slice() {
            return Ok(slice.iter().map(|&v| v as f64).collect());
        }
        return Ok(arr.as_array().iter().map(|&v| v as f64).collect());
    }
    obj.extract::<Vec<f64>>()
}

fn hann_window(n: usize) -> Vec<f64> {
    if n == 0 {
        return Vec::new();
    }
    if n == 1 {
        return vec![1.0];
    }
    let denom = (n - 1) as f64;
    let two_pi = 2.0 * std::f64::consts::PI;
    (0..n)
        .map(|i| 0.5 - 0.5 * (two_pi * (i as f64) / denom).cos())
        .collect()
}

fn median_in_place(values: &mut [f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let n = values.len();
    values.sort_unstable_by(|a, b| a.total_cmp(b));
    if n % 2 == 1 {
        values[n / 2]
    } else {
        0.5 * (values[n / 2 - 1] + values[n / 2])
    }
}

fn percentile_linear(sorted: &[f64], p: f64) -> f64 {
    let n = sorted.len();
    if n == 0 {
        return 0.0;
    }
    if n == 1 {
        return sorted[0];
    }
    let pos = (p / 100.0) * ((n - 1) as f64);
    let lo = pos.floor() as usize;
    let hi = (pos.ceil() as usize).min(n - 1);
    let frac = pos - (lo as f64);
    sorted[lo] * (1.0 - frac) + sorted[hi] * frac
}

fn stft_internal(samples: &[f64], n_fft: usize, hop: usize) -> (Vec<Complex<f64>>, usize, usize) {
    let pad_half = n_fft / 2;
    let n_bins = n_fft / 2 + 1;
    let padded_len0 = samples.len() + 2 * pad_half;
    let count = if padded_len0 <= n_fft {
        1
    } else {
        1 + (padded_len0 - n_fft + hop - 1) / hop
    };
    let total_len = ((count - 1) * hop + n_fft).max(padded_len0);
    let mut padded = vec![0.0_f64; total_len];
    padded[pad_half..pad_half + samples.len()].copy_from_slice(samples);

    let window = hann_window(n_fft);
    let mut planner = RealFftPlanner::<f64>::new();
    let r2c = planner.plan_fft_forward(n_fft);

    let mut out = vec![Complex::new(0.0_f64, 0.0_f64); count * n_bins];
    out.par_chunks_mut(n_bins).enumerate().for_each_init(
        || (vec![0.0_f64; n_fft], r2c.make_scratch_vec()),
        |(in_buf, scratch), (frame_idx, out_row)| {
            let start = frame_idx * hop;
            let src = &padded[start..start + n_fft];
            for k in 0..n_fft {
                in_buf[k] = src[k] * window[k];
            }
            let _ = r2c.process_with_scratch(in_buf, out_row, scratch);
        },
    );

    (out, count, n_bins)
}

fn istft_internal(
    flat_spec: &[Complex<f64>],
    n_frames: usize,
    length: usize,
    n_fft: usize,
    hop: usize,
) -> Vec<f64> {
    if n_frames == 0 {
        return vec![0.0_f64; length];
    }
    let n_bins = n_fft / 2 + 1;
    let window = hann_window(n_fft);
    let win_sq: Vec<f64> = window.iter().map(|&w| w * w).collect();
    let inv_n = 1.0 / (n_fft as f64);

    let mut planner = RealFftPlanner::<f64>::new();
    let c2r = planner.plan_fft_inverse(n_fft);

    let mut time_frames = vec![0.0_f64; n_frames * n_fft];
    time_frames.par_chunks_mut(n_fft).enumerate().for_each_init(
        || {
            (
                vec![Complex::new(0.0_f64, 0.0_f64); n_bins],
                c2r.make_scratch_vec(),
            )
        },
        |(spec_buf, scratch), (frame_idx, out_frame)| {
            let src = &flat_spec[frame_idx * n_bins..(frame_idx + 1) * n_bins];
            spec_buf.copy_from_slice(src);
            spec_buf[0].im = 0.0;
            spec_buf[n_bins - 1].im = 0.0;
            let _ = c2r.process_with_scratch(spec_buf, out_frame, scratch);
            for k in 0..n_fft {
                out_frame[k] *= inv_n * window[k];
            }
        },
    );

    let size = (n_frames - 1) * hop + n_fft;
    let mut signal = vec![0.0_f64; size];
    let mut weights = vec![0.0_f64; size];
    for frame_idx in 0..n_frames {
        let start = frame_idx * hop;
        let frame = &time_frames[frame_idx * n_fft..(frame_idx + 1) * n_fft];
        let sig_slice = &mut signal[start..start + n_fft];
        let w_slice = &mut weights[start..start + n_fft];
        for k in 0..n_fft {
            sig_slice[k] += frame[k];
            w_slice[k] += win_sq[k];
        }
    }

    for j in 0..size {
        if weights[j] > 1e-10 {
            signal[j] /= weights[j];
        } else {
            signal[j] = 0.0;
        }
    }

    let start = n_fft / 2;
    let end = (start + length).min(size);
    signal[start..end].to_vec()
}

#[pyfunction]
#[pyo3(signature = (signal, n_fft=1024, hop=256))]
pub fn stft_f32<'py>(
    py: Python<'py>,
    signal: &Bound<'py, PyAny>,
    n_fft: usize,
    hop: usize,
) -> PyResult<Bound<'py, PyArray2<Complex64>>> {
    if n_fft < 2 || n_fft % 2 != 0 || hop == 0 {
        return Err(PyValueError::new_err("n_fft must be even >= 2 and hop > 0"));
    }
    let samples = extract_samples_f64(signal)?;
    let (flat_spec, n_frames, n_bins) = py.allow_threads(|| stft_internal(&samples, n_fft, hop));
    let flat_py = PyArray1::from_vec(py, flat_spec);
    flat_py.reshape([n_frames, n_bins])
}

#[pyfunction]
#[pyo3(signature = (spectrum, length, n_fft=1024, hop=256))]
pub fn istft_f32<'py>(
    py: Python<'py>,
    spectrum: PyReadonlyArray2<'py, Complex64>,
    length: usize,
    n_fft: usize,
    hop: usize,
) -> PyResult<Bound<'py, PyArray1<f64>>> {
    if n_fft < 2 || n_fft % 2 != 0 || hop == 0 {
        return Err(PyValueError::new_err("n_fft must be even >= 2 and hop > 0"));
    }
    let view = spectrum.as_array();
    let shape = view.shape();
    let n_frames = shape[0];
    let n_bins = shape[1];
    if n_bins != n_fft / 2 + 1 {
        return Err(PyValueError::new_err(format!(
            "spectrum second dimension {} does not match n_fft/2 + 1 ({})",
            n_bins,
            n_fft / 2 + 1
        )));
    }
    let flat_spec: Vec<Complex<f64>> = if let Some(slice) = view.as_slice() {
        slice.to_vec()
    } else {
        view.iter().copied().collect()
    };
    let out = py.allow_threads(|| istft_internal(&flat_spec, n_frames, length, n_fft, hop));
    Ok(PyArray1::from_vec(py, out))
}

#[pyfunction]
#[pyo3(signature = (samples, sample_rate, spans, offset=0.0))]
pub fn spectral_dialogue_f32<'py>(
    py: Python<'py>,
    samples: &Bound<'py, PyAny>,
    sample_rate: i32,
    spans: Vec<(f64, f64)>,
    offset: f64,
) -> PyResult<(Option<Bound<'py, PyArray1<f64>>>, f64, f64)> {
    if sample_rate <= 0 {
        return Err(PyValueError::new_err("sample_rate must be positive"));
    }
    let signal = extract_samples_f64(samples)?;
    let sig_len = signal.len();
    let sr = sample_rate as f64;

    let result = py.allow_threads(move || {
        let n_fft = 1024usize;
        let hop = 256usize;
        let (mut spec, n_frames, n_bins) = stft_internal(&signal, n_fft, hop);

        let mut speech = vec![false; n_frames];
        for i in 0..n_frames {
            let t = offset + (i as f64) * 256.0 / sr;
            for &(start, end) in &spans {
                if t >= start - 0.08 && t <= end + 0.12 {
                    speech[i] = true;
                    break;
                }
            }
        }

        let quiet_indices: Vec<usize> = speech
            .iter()
            .enumerate()
            .filter_map(|(i, &s)| if !s { Some(i) } else { None })
            .collect();
        let quiet_count = quiet_indices.len();
        let quiet_seconds = (quiet_count as f64) * 256.0 / sr;
        let min_quiet = 20usize.max(((0.35 * sr) / 256.0) as usize);

        if quiet_count < min_quiet {
            return (None, quiet_seconds, 0.0);
        }

        // Compute per-bin median magnitude across quiet frames in parallel.
        let background: Vec<f64> = (0..n_bins)
            .into_par_iter()
            .map(|b| {
                let mut vals: Vec<f64> = quiet_indices
                    .iter()
                    .map(|&fi| {
                        let c = spec[fi * n_bins + b];
                        (c.re * c.re + c.im * c.im).sqrt()
                    })
                    .collect();
                median_in_place(&mut vals)
            })
            .collect();

        let max_freq = 7900.0_f64.min(sr / 2.0);
        let band_ok: Vec<bool> = (0..n_bins)
            .map(|b| {
                let freq = (b as f64) * sr / (n_fft as f64);
                freq >= 80.0 && freq <= max_freq
            })
            .collect();
        let bg_sq: Vec<f64> = background.iter().map(|&bg| bg * bg).collect();
        let thresh_sq: Vec<f64> = background
            .iter()
            .map(|&bg| {
                let v = 1.3 * bg;
                v * v
            })
            .collect();

        // Apply Wiener-like mask in-place across frames and accumulate speech mask sum.
        let speech_mask_sum: f64 = spec
            .par_chunks_mut(n_bins)
            .enumerate()
            .map(|(fi, row)| {
                if !speech[fi] {
                    for c in row.iter_mut() {
                        *c = Complex::new(0.0, 0.0);
                    }
                    return 0.0;
                }
                let mut frame_sum = 0.0;
                for b in 0..n_bins {
                    if !band_ok[b] {
                        row[b] = Complex::new(0.0, 0.0);
                    } else {
                        let c = row[b];
                        let mag_sq = c.re * c.re + c.im * c.im;
                        let excess = (mag_sq - thresh_sq[b]).max(0.0);
                        let m = excess / (excess + bg_sq[b] + 1e-12);
                        row[b] = Complex::new(c.re * m, c.im * m);
                        frame_sum += m;
                    }
                }
                frame_sum
            })
            .sum();

        let speech_count = n_frames - quiet_count;
        let mean_speech_mask = if speech_count > 0 {
            speech_mask_sum / ((speech_count * n_bins) as f64)
        } else {
            0.0
        };

        let voice = istft_internal(&spec, n_frames, sig_len, n_fft, hop);
        (Some(voice), quiet_seconds, mean_speech_mask)
    });

    match result {
        (Some(voice), quiet_seconds, mean_speech_mask) => {
            Ok((Some(PyArray1::from_vec(py, voice)), quiet_seconds, mean_speech_mask))
        }
        (None, quiet_seconds, mean_speech_mask) => Ok((None, quiet_seconds, mean_speech_mask)),
    }
}

#[pyfunction]
#[pyo3(signature = (samples, sample_rate=16000))]
pub fn speech_signal_stats_f32<'py>(
    py: Python<'py>,
    samples: &Bound<'py, PyAny>,
    sample_rate: i32,
) -> PyResult<(f64, f64, f64, f64)> {
    if sample_rate <= 0 {
        return Err(PyValueError::new_err("sample_rate must be positive"));
    }
    let data = extract_samples_f64(samples)?;
    let sr = sample_rate as f64;

    let res = py.allow_threads(move || {
        let frame_len = 400usize;
        let hop = 160usize;
        let n_fft = 1024usize;
        let n_bins = n_fft / 2 + 1;
        if data.len() < frame_len {
            return (0.0, 0.0, 0.0, 0.0);
        }
        let n_frames = (data.len() - frame_len) / hop + 1;
        let window = hann_window(frame_len);
        let log_n_bins = (n_bins as f64).ln();
        let inv_n_fft = 1.0 / (n_fft as f64);

        let mut planner = RealFftPlanner::<f64>::new();
        let r2c = planner.plan_fft_forward(n_fft);
        let c2r = planner.plan_fft_inverse(n_fft);

        let frame_metrics: Vec<(bool, f64, f64)> = (0..n_frames)
            .into_par_iter()
            .map_init(
                || {
                    (
                        vec![0.0_f64; n_fft],
                        vec![Complex::new(0.0_f64, 0.0_f64); n_bins],
                        vec![0.0_f64; n_fft],
                        r2c.make_scratch_vec(),
                        c2r.make_scratch_vec(),
                    )
                },
                |(in_buf, spec_buf, corr_buf, r2c_scratch, c2r_scratch), fi| {
                    let start = fi * hop;
                    let slice = &data[start..start + frame_len];
                    let mean = slice.iter().sum::<f64>() / (frame_len as f64);

                    let mut energy = 0.0;
                    for k in 0..frame_len {
                        let v = (slice[k] - mean) * window[k];
                        in_buf[k] = v;
                        energy += v * v;
                    }
                    for k in frame_len..n_fft {
                        in_buf[k] = 0.0;
                    }
                    let rms = (energy / (frame_len as f64)).sqrt();

                    let _ = r2c.process_with_scratch(in_buf, spec_buf, r2c_scratch);

                    let mut power_sum = 0.0;
                    for c in spec_buf.iter_mut() {
                        let p = c.re * c.re + c.im * c.im;
                        power_sum += p;
                        *c = Complex::new(p, 0.0);
                    }

                    let denom_power = power_sum.max(1e-12);
                    let mut ent_sum = 0.0;
                    for c in spec_buf.iter() {
                        let d = c.re / denom_power;
                        ent_sum -= d * d.max(1e-15).ln();
                    }
                    let entropy = ent_sum / log_n_bins;

                    let _ = c2r.process_with_scratch(spec_buf, corr_buf, c2r_scratch);

                    let c0 = (corr_buf[0] * inv_n_fft).max(1e-10);
                    let mut max_corr = f64::NEG_INFINITY;
                    for lag in 40..321 {
                        let v = corr_buf[lag] * inv_n_fft;
                        if v > max_corr {
                            max_corr = v;
                        }
                    }
                    let periodicity = max_corr / c0;
                    let voiced = periodicity > 0.25 && entropy > 0.35 && rms > 0.001;
                    (voiced, entropy, periodicity)
                },
            )
            .collect();

        let mut voiced_count = 0usize;
        let mut entropies = Vec::with_capacity(n_frames);
        let mut periodicities = Vec::with_capacity(n_frames);
        for (v, e, p) in frame_metrics {
            if v {
                voiced_count += 1;
            }
            entropies.push(e);
            periodicities.push(p);
        }

        let voiced_seconds = (voiced_count as f64) * 160.0 / sr;
        let voiced_fraction = (voiced_count as f64) / (n_frames as f64);
        let med_entropy = median_in_place(&mut entropies);
        let med_periodicity = median_in_place(&mut periodicities);
        (voiced_seconds, voiced_fraction, med_entropy, med_periodicity)
    });

    Ok(res)
}

#[pyfunction]
#[pyo3(signature = (samples, sample_rate=16000))]
pub fn voiced_frames_f32<'py>(
    py: Python<'py>,
    samples: &Bound<'py, PyAny>,
    sample_rate: i32,
) -> PyResult<(
    Bound<'py, PyArray1<f64>>,
    Bound<'py, PyArray1<bool>>,
    Bound<'py, PyArray1<f64>>,
    Bound<'py, PyArray1<f64>>,
)> {
    if sample_rate <= 0 {
        return Err(PyValueError::new_err("sample_rate must be positive"));
    }
    let data = extract_samples_f64(samples)?;
    let sr_i = sample_rate as usize;
    let sr = sample_rate as f64;

    let (t_vec, voiced_vec, f0_vec, db_vec) = py.allow_threads(move || {
        let length = 512usize;
        let hop = 160usize;
        let n_fft = 1024usize;
        let n_bins = n_fft / 2 + 1;
        if data.len() < length {
            return (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        }
        let n_frames = (data.len() - length) / hop + 1;
        let window = hann_window(length);
        let inv_n_fft = 1.0 / (n_fft as f64);
        let lo = (sr_i / 450).min(length.saturating_sub(1));
        let hi = (sr_i / 70).min(length).max(lo + 1);

        let mut planner = RealFftPlanner::<f64>::new();
        let r2c = planner.plan_fft_forward(n_fft);
        let c2r = planner.plan_fft_inverse(n_fft);

        let frame_out: Vec<(f64, usize, f64)> = (0..n_frames)
            .into_par_iter()
            .map_init(
                || {
                    (
                        vec![0.0_f64; n_fft],
                        vec![Complex::new(0.0_f64, 0.0_f64); n_bins],
                        vec![0.0_f64; n_fft],
                        r2c.make_scratch_vec(),
                        c2r.make_scratch_vec(),
                    )
                },
                |(in_buf, spec_buf, ac_buf, r2c_scratch, c2r_scratch), fi| {
                    let start = fi * hop;
                    let slice = &data[start..start + length];
                    let mean = slice.iter().sum::<f64>() / (length as f64);

                    let mut sq_sum = 0.0;
                    for k in 0..length {
                        let centered = slice[k] - mean;
                        sq_sum += centered * centered;
                        in_buf[k] = centered * window[k];
                    }
                    for k in length..n_fft {
                        in_buf[k] = 0.0;
                    }
                    let db = 10.0 * (sq_sum / (length as f64) + 1e-12).log10();

                    let _ = r2c.process_with_scratch(in_buf, spec_buf, r2c_scratch);
                    for c in spec_buf.iter_mut() {
                        let p = c.re * c.re + c.im * c.im;
                        *c = Complex::new(p, 0.0);
                    }
                    let _ = c2r.process_with_scratch(spec_buf, ac_buf, c2r_scratch);

                    let mut best_lag = lo;
                    let mut best_val = f64::NEG_INFINITY;
                    for lag in lo..hi {
                        let v = ac_buf[lag];
                        if v > best_val {
                            best_val = v;
                            best_lag = lag;
                        }
                    }
                    let peak = (best_val * inv_n_fft) / (ac_buf[0] * inv_n_fft + 1e-12);
                    (db, best_lag, peak)
                },
            )
            .collect();

        let db_vec: Vec<f64> = frame_out.iter().map(|&(db, _, _)| db).collect();
        let mut db_sorted = db_vec.clone();
        db_sorted.sort_unstable_by(|a, b| a.total_cmp(b));
        let floor = percentile_linear(&db_sorted, 20.0);
        let p95 = percentile_linear(&db_sorted, 95.0);
        let threshold = (-50.0_f64).max((floor + 9.0).min(p95 - 24.0));

        let mut t_vec = Vec::with_capacity(n_frames);
        let mut voiced_vec = Vec::with_capacity(n_frames);
        let mut f0_vec = Vec::with_capacity(n_frames);

        for (fi, &(db, lag, peak)) in frame_out.iter().enumerate() {
            let is_voiced = db > threshold && peak > 0.42;
            t_vec.push(((fi * hop) as f64 + (length as f64) / 2.0) / sr);
            voiced_vec.push(is_voiced);
            f0_vec.push(if is_voiced && lag > 0 {
                sr / (lag as f64)
            } else {
                0.0
            });
        }

        (t_vec, voiced_vec, f0_vec, db_vec)
    });

    Ok((
        PyArray1::from_vec(py, t_vec),
        PyArray1::from_vec(py, voiced_vec),
        PyArray1::from_vec(py, f0_vec),
        PyArray1::from_vec(py, db_vec),
    ))
}

#[pyfunction]
#[pyo3(signature = (samples, voiced, sample_rate=16000, eq_bands=None))]
pub fn ltas_f32<'py>(
    py: Python<'py>,
    samples: &Bound<'py, PyAny>,
    voiced: PyReadonlyArray1<'py, bool>,
    sample_rate: i32,
    eq_bands: Option<Vec<f64>>,
) -> PyResult<Option<Vec<f64>>> {
    if sample_rate <= 0 {
        return Err(PyValueError::new_err("sample_rate must be positive"));
    }
    let data = extract_samples_f64(samples)?;
    let voiced_flags: Vec<bool> = if let Ok(slice) = voiced.as_slice() {
        slice.to_vec()
    } else {
        voiced.as_array().iter().copied().collect()
    };
    let bands = eq_bands.unwrap_or_else(|| DEFAULT_EQ_BANDS.to_vec());
    let sr = sample_rate as f64;

    let result = py.allow_threads(move || {
        let length = 512usize;
        let hop = 160usize;
        let n_bins = length / 2 + 1;
        if data.len() < length {
            return None;
        }
        let max_frames = (data.len() - length) / hop + 1;
        let active_indices: Vec<usize> = voiced_flags
            .iter()
            .take(max_frames)
            .enumerate()
            .filter_map(|(i, &v)| if v { Some(i) } else { None })
            .collect();
        if active_indices.len() < 15 {
            return None;
        }

        let window = hann_window(length);
        let mut planner = RealFftPlanner::<f64>::new();
        let r2c = planner.plan_fft_forward(length);

        let power_sum = active_indices
            .par_iter()
            .fold(
                || {
                    (
                        vec![0.0_f64; n_bins],
                        vec![0.0_f64; length],
                        vec![Complex::new(0.0_f64, 0.0_f64); n_bins],
                        r2c.make_scratch_vec(),
                    )
                },
                |(mut acc, mut in_buf, mut spec_buf, mut scratch), &fi| {
                    let start = fi * hop;
                    let slice = &data[start..start + length];
                    for k in 0..length {
                        in_buf[k] = slice[k] * window[k];
                    }
                    let _ = r2c.process_with_scratch(&mut in_buf, &mut spec_buf, &mut scratch);
                    for b in 0..n_bins {
                        let c = spec_buf[b];
                        acc[b] += c.re * c.re + c.im * c.im;
                    }
                    (acc, in_buf, spec_buf, scratch)
                },
            )
            .map(|(acc, _, _, _)| acc)
            .reduce(
                || vec![0.0_f64; n_bins],
                |mut a, b| {
                    for k in 0..n_bins {
                        a[k] += b[k];
                    }
                    a
                },
            );

        let inv_count = 1.0 / (active_indices.len() as f64);
        let spectrum: Vec<f64> = power_sum.into_iter().map(|v| v * inv_count).collect();
        let df = sr / (length as f64);

        let mut shape = Vec::with_capacity(bands.len());
        for &center in &bands {
            let lo = center / 1.12246;
            let hi = center * 1.12246;
            let mut sum = 0.0;
            let mut cnt = 0usize;
            for b in 0..n_bins {
                let freq = (b as f64) * df;
                if freq >= lo && freq < hi {
                    sum += spectrum[b];
                    cnt += 1;
                }
            }
            let power = if cnt > 0 {
                sum / (cnt as f64)
            } else {
                // Linear interpolation matching np.interp(center, frequencies, spectrum)
                let idx_f = center / df;
                if idx_f <= 0.0 {
                    spectrum[0]
                } else if idx_f >= (n_bins - 1) as f64 {
                    spectrum[n_bins - 1]
                } else {
                    let i0 = idx_f.floor() as usize;
                    let frac = idx_f - (i0 as f64);
                    spectrum[i0] * (1.0 - frac) + spectrum[i0 + 1] * frac
                }
            };
            shape.push(10.0 * (power + 1e-12).log10());
        }

        if shape.is_empty() {
            return Some(Vec::new());
        }
        let mean = shape.iter().sum::<f64>() / (shape.len() as f64);
        let centered: Vec<f64> = shape
            .into_iter()
            .map(|v| ((v - mean) * 1000.0).round() / 1000.0)
            .collect();
        Some(centered)
    });

    Ok(result)
}

#[pyfunction]
pub fn color_histogram_rgb<'py>(
    py: Python<'py>,
    rgb_bytes: &[u8],
) -> PyResult<Bound<'py, PyArray1<f64>>> {
    if rgb_bytes.len() % 3 != 0 {
        return Err(PyValueError::new_err(
            "rgb_bytes length must be a multiple of 3",
        ));
    }
    let data = rgb_bytes.to_vec();
    let hist = py.allow_threads(move || {
        let mut counts = [0u64; 192];
        let mut total = 0u64;
        for px in data.chunks_exact(3) {
            let r = px[0];
            let g = px[1];
            let b = px[2];
            let maxc = r.max(g).max(b);
            let minc = r.min(g).min(b);
            let v = maxc;
            let (h, s) = if minc == maxc {
                (0u8, 0u8)
            } else {
                // Exact match to Pillow's Convert.c rgb2hsv_row
                let delta = (maxc - minc) as f32;
                let s = (255.0_f64 * (delta as f64) / (maxc as f64)) as u8;
                let rc = ((maxc - r) as f32) / delta;
                let gc = ((maxc - g) as f32) / delta;
                let bc = ((maxc - b) as f32) / delta;
                let mut h: f32 = if r == maxc {
                    bc - gc
                } else if g == maxc {
                    (2.0_f64 + (rc as f64) - (bc as f64)) as f32
                } else {
                    (4.0_f64 + (gc as f64) - (rc as f64)) as f32
                };
                h = ((h as f64) / 6.0_f64) as f32;
                if h < 0.0 {
                    h = ((h as f64) + 1.0_f64) as f32;
                } else if h >= 1.0 {
                    h = ((h as f64) - 1.0_f64) as f32;
                }
                let h_u8 = ((h as f64) * 255.0_f64) as u8;
                (h_u8, s)
            };
            let h_bin = ((h as usize) * 12) >> 8;
            let s_bin = ((s as usize) * 4) >> 8;
            let v_bin = ((v as usize) * 4) >> 8;
            counts[h_bin * 16 + s_bin * 4 + v_bin] += 1;
            total += 1;
        }
        let denom = total.max(1) as f64;
        counts.iter().map(|&c| (c as f64) / denom).collect::<Vec<f64>>()
    });
    Ok(PyArray1::from_vec(py, hist))
}
