import { analysisPolicy } from './route-analysis.mjs';

// Display bins only: never clamp the processed grade itself.
export const gradientScale = Object.freeze([
  {label:'Descent < −0.5%',color:'#79bed1'},
  {label:'Flat / gentle −0.5–3%',color:'#eee3a1'},
  {label:'Climb 3–6%',color:'#efbd67'},
  {label:'Climb 6–10%',color:'#ed8e49'},
  {label:'Steep ≥10%',color:'#df5c48'},
  {label:'Unknown',color:'#8d9c99'},
].map(Object.freeze));
export function gradientColour(grade) {
  const index = !Number.isFinite(grade) ? 5 :
    grade < -analysisPolicy.flatGradePercent ? 0 :
    grade < 3 ? 1 : grade < 6 ? 2 : grade < 10 ? 3 : 4;
  return gradientScale[index].color;
}

/**
 * One distance-weighted grade per displayed CSS column, O(windows + columns).
 * No raw points, interpolation recipe or model limits enter this display.
 * Gaps/invalid grades make the affected column unknown, never implicitly flat.
 */
export function gradientColumns(analysis, width) {
  const count = Number.isFinite(width) && width > 0 ? Math.min(8192,Math.ceil(width)) : 0;
  const unknown = () => Array(count).fill(null);
  const distance = analysis?.distanceM, windows = analysis?.windows;
  if (!count || analysis?.status !== 'supported' || !Number.isFinite(distance) || distance <= 0 ||
      !Array.isArray(windows) || !windows.length) return unknown();
  let previous = 0;
  for (const w of windows) {
    if (!w || !Number.isFinite(w.startM) || !Number.isFinite(w.endM) ||
        w.startM < previous || w.endM <= w.startM || w.endM > distance) return unknown();
    previous = w.endM;
  }
  const result = [];
  let index = 0;
  for (let column=0; column<count; column++) {
    const start = column/count*distance, end = (column+1)/count*distance;
    let position = start, sum = 0, valid = true;
    while (index < windows.length && windows[index].endM <= start) index++;
    while (position < end) {
      const w = windows[index];
      if (!w || w.startM > position) { valid = false; break; }
      const next = Math.min(end,w.endM);
      if (!Number.isFinite(w.gradePercent)) valid = false;
      else sum += w.gradePercent*((next-position)/(end-start));
      position = next;
      if (w.endM <= end) index++;
    }
    result.push(valid && Number.isFinite(sum) ? sum : null);
  }
  return result;
}
