import {MAX_COMPARISON_AXES, type Axis, type PCA, type Row} from './model.ts'

type Result = {pca: PCA, rows: Row[]} | {error: string}

// Average ties within the complete cases. For a tied run [i,j), i+j-n
// equals twice its mean rank minus twice the overall mean rank.
function standardizedRanks(values: number[]): Float64Array | null {
  const n = values.length
  const order = values.map((_, i) => i).sort((i, j) => values[i] - values[j])
  const ranks = new Float64Array(n)
  let sumSquares = 0
  for (let i = 0; i < n;) {
    let j = i + 1
    while (j < n && values[order[j]] === values[order[i]]) ++j
    const centered = i + j - n
    sumSquares += (j - i) * centered * centered
    for (let k = i; k < j; ++k) ranks[order[k]] = centered
    i = j
  }
  if (!sumSquares) return null
  const std = Math.sqrt(sumSquares / n)
  for (let i = 0; i < n; ++i) ranks[i] /= std
  return ranks
}

// Symmetric Jacobi rotations on the selected axes' correlation matrix.
// The columns of v accumulate its orthonormal eigenvectors.
function diagonalize(a: number[][]) {
  const d = a.length
  const v = a.map((row, i) => row.map((_, j) => Number(i === j)))
  for (let step = 0; step < 64 * d * d; ++step) {
    let p = 0, q = 1
    for (let i = 0; i < d; ++i) {
      for (let j = i + 1; j < d; ++j) {
        if (Math.abs(a[i][j]) > Math.abs(a[p][q])) { p = i; q = j }
      }
    }
    const b = a[p][q]
    if (Math.abs(b) <= 1e-14) {
      const eigenvalues = a.map((row, i) => Math.max(0, row[i]))
      const components = v.map((_, i) => i).sort((i, j) => eigenvalues[j] - eigenvalues[i]).slice(0, 3)
      // Match the server convention: the largest absolute loading is positive.
      const signs = components.map(j => {
        let max = v[0][j]
        for (const row of v) if (Math.abs(row[j]) > Math.abs(max)) max = row[j]
        return max < 0 ? -1 : 1
      })
      const total = eigenvalues.reduce((s, n) => s + n, 0)
      return {
        variance: components.map(j => eigenvalues[j] / total),
        loadings: v.map(row => components.map((j, k) => row[j] * signs[k])),
      }
    }
    const tau = (a[q][q] - a[p][p]) / (2 * b)
    const t = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau))
    const c = 1 / Math.hypot(1, t), s = c * t
    a[p][p] -= t * b
    a[q][q] += t * b
    a[p][q] = a[q][p] = 0
    for (let i = 0; i < d; ++i) {
      if (i !== p && i !== q) {
        const x = a[i][p], y = a[i][q]
        a[p][i] = a[i][p] = c * x - s * y
        a[q][i] = a[i][q] = s * x + c * y
      }
      const x = v[i][p], y = v[i][q]
      v[i][p] = c * x - s * y
      v[i][q] = s * x + c * y
    }
  }
  return null
}

export function customPCA(rows: Row[], axes: Axis[]): Result {
  const features = axes.map(a => a.key)
  if (axes.length < 3 || axes.length > MAX_COMPARISON_AXES || new Set(features).size !== axes.length) {
    return {error: `PCAには異なる3〜${MAX_COMPARISON_AXES}指標が必要です。「軸を編集」で指標を選んでください。`}
  }
  const complete: number[] = []
  rows.forEach((row, i) => {
    if (axes.every(a => {
      const n = row.values[a.key]
      return typeof n === 'number' && Number.isFinite(n) && (!a.log || n > 0)
    })) complete.push(i)
  })
  const count = complete.length
  if (count < 4) {
    return {error: '全指標がそろう銘柄は' + count + '件です。3成分の計算には4件以上必要です。欠損の少ない指標に替えてください。'}
  }
  const columns: Float64Array[] = []
  for (const axis of axes) {
    const z = standardizedRanks(complete.map(i => rows[i].values[axis.key]!))
    if (!z) return {error: '全指標がそろう銘柄で「' + axis.label + '」の値がすべて同じです。別の指標に替えてください。'}
    columns.push(z)
  }
  const corr = columns.map(x => columns.map(y => {
    let dot = 0
    for (let i = 0; i < count; ++i) dot += x[i] * y[i]
    return dot / count
  }))
  const result = diagonalize(corr)
  if (!result) return {error: '主成分の計算が収束しませんでした。指標の組み合わせを替えてください。'}
  if (result.variance[2] < 1e-13) {
    return {error: '指標の順位が重なり、独立した3成分を求められません。異なる動きの指標を加えてください。'}
  }
  let k = 0
  const projected = rows.map((row, i) => {
    const values = {...row.values}
    values.projection_x = values.projection_y = values.projection_z = null
    if (complete[k] === i) {
      const scores = [0, 0, 0]
      for (let j = 0; j < columns.length; ++j) {
        for (let h = 0; h < 3; ++h) scores[h] += columns[j][k] * result.loadings[j][h]
      }
      values.projection_x = scores[0]
      values.projection_y = scores[1]
      values.projection_z = scores[2]
      ++k
    }
    return {...row, values}
  })
  return {pca: {features, count, ...result}, rows: projected}
}
