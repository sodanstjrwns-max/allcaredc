// ============================================================
// 비포애프터(진료사례) 카테고리 — 원장 편집 가능(R2 저장) + 기본값 폴백
//   2026-12-04 권민수 원장 요청: 칼럼 카테고리와 똑같이 관리자에서 추가·이름 변경·삭제·순서 변경
//   - 저장 위치: R2 data/case-categories.json  [{ slug, name, sort }]
//   - 저장본이 없거나 읽기 실패 시 기본값 = 그동안 고정이던 진료 목록(TREATMENTS) 순서·이름 그대로
//   - 사례의 category 값은 slug 이므로, 이름을 바꿔도 사례 분류·주소(/cases?cat=slug)는 그대로
//   - 사례가 1건이라도 있는 카테고리는 삭제 불가(routes/admin.ts)
// ============================================================
import type { Bindings } from './auth'
import { r2Get, r2Put } from './store'
import { TREATMENTS, type ColumnCategory } from '../data/clinic'
import { normalizeCategories } from './column-categories'

export type CaseCategory = ColumnCategory

const KEY = 'data/case-categories.json'

export function defaultCaseCategories(): CaseCategory[] {
  return TREATMENTS.map((t, i) => ({ slug: t.slug, name: t.name, sort: i }))
}

// 저장된 목록을 로드. 없거나 실패하면 기본값.
export async function getCaseCategories(env: Bindings): Promise<CaseCategory[]> {
  try {
    const stored = await r2Get<CaseCategory[]>(env, KEY)
    if (Array.isArray(stored) && stored.length) return normalizeCategories(stored)
  } catch {}
  return defaultCaseCategories()
}

export async function saveCaseCategories(env: Bindings, list: CaseCategory[]): Promise<CaseCategory[]> {
  const clean = normalizeCategories(list)
  await r2Put(env, KEY, clean)
  return clean
}

// 표기명: 관리 목록 → 진료명(목록에서 빠진 옛 진료 slug) → slug
export function caseCategoryName(slug: string, cats: CaseCategory[] = defaultCaseCategories()): string {
  return cats.find(c => c.slug === slug)?.name
    || TREATMENTS.find(t => t.slug === slug)?.name
    || slug
}
