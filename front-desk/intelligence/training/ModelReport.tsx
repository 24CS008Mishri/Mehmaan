import type { Report } from './contracts';
import css from './training.module.css';

export default function ModelReport({ report }: { report: Report }) {
  const active = report.details.active_comparison as { version: number; value: number } | undefined;
  const max = Math.max(report.baseline, report.candidate, active?.value ?? 0, .001);
  const series = report.details.series;
  const forecasts = series?.filter(row => row.item === series[0].item).slice(0, 14);
  const forecastPeak = Math.max(1, ...(forecasts ?? []).map(row => Math.max(row.actual, row.forecast)));
  return <div className={css.report}>
    <p>{report.source} · {report.split} · {report.samples.toLocaleString()} samples · {report.passed ? 'Passed gate' : 'Below gate'}</p>
    <h3>{report.metric.replaceAll('_', ' ')}</h3>
    {report.baseline_name && <p>Baseline · {report.baseline_name}{report.metric === 'mae' && ' · Lower is better'}</p>}
    {[['Candidate', report.candidate], ['Baseline', report.baseline],
      ...(active ? [[`Active comparator v${active.version}`, active.value]] : [])].map(([label, score]) =>
      <div className={css.metric} key={label}><span>{label}</span><div><i style={{ width: Number(score) / max * 100 + '%' }} /></div>
        <strong>{Number(score).toFixed(3)}</strong></div>)}
    {report.details.confusion && <details><summary>Confusion matrix and class scores</summary>
      <div className={css.scroll}><table><thead><tr><th>Actual ↓ / Predicted →</th>{report.details.classes?.map(label =>
        <th key={label}>{label}</th>)}</tr></thead><tbody>{report.details.confusion.map((row, index) =>
          <tr key={index}><th>{report.details.classes?.[index]}</th>{row.map((value, column) => <td key={column}>{value}</td>)}</tr>)}</tbody></table></div>
      {Object.entries(report.details.per_class ?? {}).filter(([, value]) => typeof value === 'object').map(([name, value]) =>
        <p key={name}>{name} · precision {value.precision.toFixed(2)} · recall {value.recall.toFixed(2)}</p>)}
    </details>}
    {series?.length ? <details><summary>Held-out forecast and observed demand</summary>
      <p>{series[0].item} · Observed in cyan and forecast in violet</p>
      <div className={css.forecasts} role="img" aria-label={'Daily observed versus forecast units for ' + series[0].item}>
        {forecasts?.map(row => <span key={row.day} title={row.day + ' · ' + row.actual + ' observed · ' + row.forecast + ' forecast'}>
          <i style={{ height: row.actual / forecastPeak * 100 + '%' }} />
          <i style={{ height: row.forecast / forecastPeak * 100 + '%' }} />
        </span>)}
      </div>
      <div className={css.scroll}><table><thead><tr><th>Day</th><th>Item</th><th>Actual</th><th>Forecast</th></tr></thead>
        <tbody>{series.slice(0, 20).map(row => <tr key={row.day + row.item}><td>{row.day}</td><td>{row.item}</td>
          <td>{row.actual}</td><td>{row.forecast}</td></tr>)}</tbody></table></div>
    </details> : null}
    {report.details.error_bins && <details><summary>Forecast error distribution</summary>
      <div className={css.distribution}>{Object.entries(report.details.error_bins).sort(([a], [b]) => Number(a) - Number(b))
        .map(([bin, count]) => <div key={bin} title={`${bin} to ${Number(bin) + 5}: ${count}`}>
          <i style={{ height: count / Math.max(1, ...Object.values(report.details.error_bins!)) * 68 + 'px' }} /><small>{bin}</small></div>)}</div>
    </details>}
    <details><summary>Additional metrics and slices</summary>
      {Object.entries(report.details).filter(([, value]) => typeof value !== 'object').map(([key, value]) =>
        <p key={key}>{key.replaceAll('_',' ')} · {String(typeof value === 'number' ? Number(value.toFixed(3)) : value)}</p>)}
      {Object.entries(report.slices).map(([key, value]) => <p key={key}>{key} · {Object.entries(value).map(([metric, n]) =>
        `${metric} ${Number(n.toFixed(3))}`).join(' · ')}</p>)}
    </details>
  </div>;
}
