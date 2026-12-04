import { Hono } from 'hono'
import { Bindings, getAdmin, setAdminSession, clearSession, secret } from '../lib/auth'
import { verifyToken } from '../lib/auth'
import { getCookie } from 'hono/cookie'
import { listCollection, saveCollection, addToCollection, updateInCollection, removeFromCollection, uid, r2PutBinary, r2GetBinary, r2Delete, getViews, isLive, kstInputToMs } from '../lib/store'
import { notifySearchEngines } from '../lib/indexnow'
import {
  AdminLogin, AdminDashboard, AdminReservations, AdminMembers, AdminCases, AdminCaseForm,
  AdminColumns, AdminColumnForm, AdminNotices, AdminNoticeForm,
  AdminEvents, AdminEventForm, AdminPricing, AdminColumnCategories, AdminCaseCategories, AdminSettings, AdminSchedule,
} from '../pages/admin'
import { getNotifySettings, saveNotifySettings, sendTelegram, notifyNewReservation } from '../lib/notify'
import { getSchedule, saveSchedule, daysInMonth, defaultState, kstYm, validYm, scheduleVersion, DAY_STATES, cleanCustom, type DayState } from '../lib/schedule'
import { getColumnCategories, saveColumnCategories, slugifyCategory, CATEGORY_SLUG_RE } from '../lib/column-categories'
import { getCaseCategories, saveCaseCategories, caseCategoryName } from '../lib/case-categories'
import { loadPriceTable, savePriceTable } from '../lib/pricing'
import type { PriceGroup } from '../data/clinic'
import { fetchSiteStats, renderStatsPage, isValidStatsKey } from './stats'
import { SEED_COLUMNS, Column } from '../pages/column'
import { SEED_NOTICES, Notice, allActivePopupNotices, newPreviewToken } from '../pages/notice'
import { SEED_EVENTS, EventItem } from '../pages/event'
import { CaseItem } from '../pages/cases'

// /admin prefix로 마운트되므로 내부 경로는 prefix 제외
export const admin = new Hono<{ Bindings: Bindings }>()

function ADMIN_PW(env: Bindings) { return env.ADMIN_PASSWORD || 'kms218588' }

// 인증 미들웨어 (로그인 페이지 제외) — admin 라우터 내부에서만 작동
admin.use('*', async (c, next) => {
  const path = c.req.path
  if (path === '/admin/login' || path === '/admin/logout') return next()
  // /admin/stats 는 ?key=<사이트 토큰|마스터 키> 로도 접근 허용
  if (path === '/admin/stats' && isValidStatsKey(c.req.query('key'))) return next()
  if (!(await getAdmin(c))) return c.redirect('/admin/login')
  return next()
})

// ── 로그인 ──
admin.get('/login', async (c) => {
  if (await getAdmin(c)) return c.redirect('/admin')
  return c.html(AdminLogin().toString())
})
admin.post('/login', async (c) => {
  const form = await c.req.parseBody()
  if (String(form.password) === ADMIN_PW(c.env)) {
    await setAdminSession(c)
    return c.redirect('/admin')
  }
  return c.html(AdminLogin('비밀번호가 올바르지 않습니다.').toString())
})
admin.post('/logout', (c) => { clearSession(c, 'admin_session'); return c.redirect('/admin/login') })

// ── 대시보드 ──
admin.get('/', async (c) => {
  const reservations = await listCollection<any>(c.env, 'reservations')
  const cases = await listCollection<any>(c.env, 'cases')
  const columns = await listCollection<any>(c.env, 'columns')
  const members = await listCollection<any>(c.env, 'users')
  const notices = await listCollection<any>(c.env, 'notices')

  // 조회수 합산 (칼럼 + 케이스 + 공지)
  const colViews = await viewsMap(c.env, 'column', columns)
  const caseViews = await viewsMap(c.env, 'case', cases)
  const noticeViews = await viewsMap(c.env, 'notice', notices)
  const sumViews = (m: Record<string, number>) => Object.values(m).reduce((a, b) => a + b, 0)
  const totalViews = sumViews(colViews) + sumViews(caseViews) + sumViews(noticeViews)

  // 인기 콘텐츠 Top 3 (조회수 기준)
  const ranked = [
    ...columns.map(x => ({ title: x.title, type: '칼럼', url: `/column/${x.slug}`, v: colViews[x.id] || 0 })),
    ...cases.map(x => ({ title: x.title, type: '사례', url: `/cases`, v: caseViews[x.id] || 0 })),
    ...notices.map(x => ({ title: x.title, type: '공지', url: `/notice/${x.id}`, v: noticeViews[x.id] || 0 })),
  ].sort((a, b) => b.v - a.v).slice(0, 5)

  // 최근 7일 신규 예약
  const weekAgo = Date.now() - 7 * 86400000
  const weekReservations = reservations.filter(r => (r.createdAt || 0) >= weekAgo).length

  return c.html(AdminDashboard({
    reservations: reservations.length,
    newReservations: reservations.filter(r => r.status === '신규').length,
    weekReservations,
    cases: cases.length, columns: columns.length, members: members.length, notices: notices.length,
    totalViews,
    recentReservations: reservations.slice(0, 5),
    topContent: ranked,
  }).toString())
})

// ── 사이트 통계 (중앙 대시보드 연동) ──
admin.get('/stats', async (c) => {
  const days = [7, 28, 90].includes(Number(c.req.query('days'))) ? Number(c.req.query('days')) : 28
  const reservations = await listCollection<any>(c.env, 'reservations').catch(() => [])
  return c.html(renderStatsPage(await fetchSiteStats(), { reservations, days }))
})

// ── 예약 ──
admin.get('/reservations', async (c) => {
  const items = await listCollection<any>(c.env, 'reservations')
  return c.html(AdminReservations(items).toString())
})
admin.post('/reservations/:id/status', async (c) => {
  const form = await c.req.parseBody()
  await updateInCollection(c.env, 'reservations', c.req.param('id'), { status: String(form.status), updatedAt: Date.now() })
  return c.redirect('/admin/reservations')
})
// 담당자 지정 + 처리 메모 저장
admin.post('/reservations/:id/note', async (c) => {
  const form = await c.req.parseBody()
  const patch: any = { updatedAt: Date.now() }
  if (form.status !== undefined) patch.status = String(form.status)
  if (form.assignee !== undefined) patch.assignee = String(form.assignee).slice(0, 30)
  if (form.memo !== undefined) patch.memo = String(form.memo).slice(0, 1000)
  await updateInCollection(c.env, 'reservations', c.req.param('id'), patch)
  return c.redirect('/admin/reservations')
})
admin.post('/reservations/:id/delete', async (c) => {
  await removeFromCollection(c.env, 'reservations', c.req.param('id'))
  return c.redirect('/admin/reservations')
})

// ── 회원 ──
admin.get('/members', async (c) => {
  const users = await listCollection<any>(c.env, 'users')
  return c.html(AdminMembers(users).toString())
})

// 조회수 맵 헬퍼
async function viewsMap(env: Bindings, type: string, items: { id: string }[]): Promise<Record<string, number>> {
  const entries = await Promise.all(items.map(async i => [i.id, await getViews(env, type, i.id)] as const))
  return Object.fromEntries(entries)
}

// ── 에디터 이미지 업로드 (다중 파일 → R2) ──
admin.post('/upload-image', async (c) => {
  const form = await c.req.parseBody({ all: true })
  let files = form['files'] as unknown as File | File[]
  if (!files) return c.json({ error: 'no files' }, 400)
  if (!Array.isArray(files)) files = [files]
  const urls: string[] = []
  for (const file of files) {
    if (!file || typeof file !== 'object' || !(file as any).size) continue
    const ext = (((file as any).name || '').split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
    const key = `uploads/columns/${uid('img_')}.${ext}`
    await r2PutBinary(c.env, key, await (file as any).arrayBuffer(), (file as any).type || 'image/jpeg')
    urls.push(`/${key}`)
  }
  return c.json({ urls })
})

// ── 비포애프터 ──
admin.get('/cases', async (c) => {
  const items = await listCollection<CaseItem>(c.env, 'cases')
  return c.html(AdminCases(items, await viewsMap(c.env, 'case', items), await getCaseCategories(c.env)).toString())
})
admin.get('/cases/new', async (c) => c.html(AdminCaseForm(undefined, await getCaseCategories(c.env)).toString()))
admin.post('/cases/new', async (c) => {
  const form = await c.req.parseBody()
  const id = uid('case_')
  const item: any = {
    id, title: String(form.title || ''), description: String(form.description || ''),
    ageGroup: String(form.ageGroup || ''), gender: String(form.gender || ''),
    category: String(form.category || ''), region: String(form.region || ''),
    doctor: String(form.doctor || ''), period: String(form.period || ''),
    createdAt: Date.now(), ...parsePub(form),
  }
  // 이미지 업로드 → R2
  for (const field of ['panoBefore', 'panoAfter', 'intraBefore', 'intraAfter']) {
    const file = form[field] as unknown as File
    if (file && typeof file === 'object' && (file as any).size > 0) {
      const ext = ((file as any).name || '').split('.').pop() || 'jpg'
      const key = `cases/${id}/${field}.${ext}`
      await r2PutBinary(c.env, key, await (file as any).arrayBuffer(), (file as any).type || 'image/jpeg')
      item[field] = key
    }
  }
  await addToCollection(c.env, 'cases', item)
  // 자동 색인: 공개된 케이스만 개별 사례 URL + 목록 통보 (백그라운드, 응답 지연 없음)
  notifyIfLive(c, item, `/cases/${item.id}`, '/cases')
  return c.redirect('/admin/cases')
})
// 관리자 폼 미리보기용 케이스 이미지 서빙 (인증된 admin 영역 · 게이팅 없이 원본)
admin.get('/case-media/:id/:field', async (c) => {
  const { id, field } = c.req.param()
  const cases = await listCollection<any>(c.env, 'cases')
  const item = cases.find(x => x.id === id)
  const key = item && item[field]
  if (!key) return c.notFound()
  const obj = await r2GetBinary(c.env, key)
  if (!obj) return c.notFound()
  return new Response(obj.body as any, { headers: { 'Content-Type': obj.contentType, 'Cache-Control': 'private, no-store' } })
})
// 비포애프터 수정
admin.get('/cases/:id/edit', async (c) => {
  const items = await listCollection<CaseItem>(c.env, 'cases')
  const item = items.find(x => x.id === c.req.param('id'))
  if (!item) return c.notFound()
  return c.html(AdminCaseForm(item, await getCaseCategories(c.env)).toString())
})
admin.post('/cases/:id/edit', async (c) => {
  const id = c.req.param('id')
  const form = await c.req.parseBody()
  const patch: any = {
    updatedAt: Date.now(), // 사례 수정일 → 사이트맵 lastmod·lastReviewed
    title: String(form.title || ''), description: String(form.description || ''),
    ageGroup: String(form.ageGroup || ''), gender: String(form.gender || ''),
    category: String(form.category || ''), region: String(form.region || ''),
    doctor: String(form.doctor || ''), period: String(form.period || ''),
    updatedAt: Date.now(), ...parsePub(form),
  }
  // 새로 올린 파일만 R2 교체 — 비워두면 기존 사진 유지
  for (const field of ['panoBefore', 'panoAfter', 'intraBefore', 'intraAfter']) {
    const file = form[field] as unknown as File
    if (file && typeof file === 'object' && (file as any).size > 0) {
      const ext = ((file as any).name || '').split('.').pop() || 'jpg'
      const key = `cases/${id}/${field}.${ext}`
      await r2PutBinary(c.env, key, await (file as any).arrayBuffer(), (file as any).type || 'image/jpeg')
      patch[field] = key
    }
  }
  await updateInCollection<CaseItem>(c.env, 'cases', id, patch)
  notifyIfLive(c, patch, `/cases/${id}`, '/cases')
  return c.redirect('/admin/cases')
})
admin.post('/cases/:id/delete', async (c) => {
  await removeFromCollection(c.env, 'cases', c.req.param('id'))
  return c.redirect('/admin/cases')
})

// ── 칼럼 ──
admin.get('/columns', async (c) => {
  const items = await listCollection<Column>(c.env, 'columns')
  return c.html(AdminColumns(items, await viewsMap(c.env, 'column', items), await getColumnCategories(c.env)).toString())
})
admin.get('/columns/new', async (c) => {
  const items = await listCollection<Column>(c.env, 'columns')
  return c.html(AdminColumnForm(undefined, items, await getColumnCategories(c.env)).toString())
})
admin.post('/columns/new', async (c) => {
  const form = await c.req.parseBody({ all: true }) // §S20②: relatedSlugs 체크박스 복수 수집
  const title = String(form.title || '')
  const slug = String(form.slug || '').trim() || slugify(title)
  const now = Date.now()
  const published = !!form.published
  await addToCollection<Column>(c.env, 'columns', {
    id: uid('col_'), slug, title,
    excerpt: String(form.excerpt || ''), body: String(form.body || ''),
    author: String(form.author || ''), category: String(form.category || ''),
    thumbnail: String(form.thumbnail || '') || undefined,
    thumbnailAlt: String(form.thumbnailAlt || '') || undefined,
    metaTitle: String(form.metaTitle || '') || undefined,
    metaDesc: String(form.metaDesc || '') || undefined,
    keywords: parseKeywords(form.keywords),
    faqs: parseFaqs(form.faqs),
    relatedSlugs: parseRelatedSlugs(form.relatedSlugs),
    published, publishAt: kstInputToMs(form.publishAt), createdAt: now, updatedAt: now,
  } as any)
  // 자동 색인: 지금 공개된 글만 검색엔진에 즉시 통보 (임시저장·예약은 제외)
  if (published && isLive({ publishAt: kstInputToMs(form.publishAt) })) c.executionCtx.waitUntil(notifySearchEngines(`/column/${slug}`, '/column'))
  return c.redirect('/admin/columns')
})
admin.get('/columns/:id/edit', async (c) => {
  const items = await listCollection<Column>(c.env, 'columns')
  const col = items.find(x => x.id === c.req.param('id'))
  if (!col) return c.notFound()
  return c.html(AdminColumnForm(col, items, await getColumnCategories(c.env)).toString())
})
admin.post('/columns/:id/edit', async (c) => {
  const form = await c.req.parseBody({ all: true }) // §S20②: relatedSlugs 체크박스 복수 수집
  const title = String(form.title || '')
  const editSlug = String(form.slug || '').trim() || slugify(title)
  const published = !!form.published
  await updateInCollection<Column>(c.env, 'columns', c.req.param('id'), {
    title, slug: editSlug,
    excerpt: String(form.excerpt || ''), body: String(form.body || ''),
    author: String(form.author || ''), category: String(form.category || ''),
    thumbnail: String(form.thumbnail || '') || undefined,
    thumbnailAlt: String(form.thumbnailAlt || '') || undefined,
    metaTitle: String(form.metaTitle || '') || undefined,
    metaDesc: String(form.metaDesc || '') || undefined,
    keywords: parseKeywords(form.keywords),
    faqs: parseFaqs(form.faqs),
    relatedSlugs: parseRelatedSlugs(form.relatedSlugs),
    published, publishAt: kstInputToMs(form.publishAt), updatedAt: Date.now(),
  } as any)
  // 자동 색인: 공개 상태로 수정된 글은 갱신 통보 (구글이 lastmod 보고 재크롤)
  if (published && isLive({ publishAt: kstInputToMs(form.publishAt) })) c.executionCtx.waitUntil(notifySearchEngines(`/column/${editSlug}`, '/column'))
  return c.redirect('/admin/columns')
})
admin.post('/columns/:id/delete', async (c) => {
  await removeFromCollection(c.env, 'columns', c.req.param('id'))
  return c.redirect('/admin/columns')
})

// ── 칼럼 카테고리 (2026-09-23 원장 요청: 관리자 직접 추가·이름변경·삭제·순서) ──
//   R2 data/column-categories.json — 저장본이 없으면 기본값(COLUMN_CATEGORIES)을 시드로 저장
async function categoryUsage(env: Bindings): Promise<Record<string, number>> {
  const cols = await listCollection<Column>(env, 'columns')
  const usage: Record<string, number> = {}
  for (const col of cols) usage[col.category] = (usage[col.category] || 0) + 1
  return usage
}
async function renderCategories(c: any, msg?: { ok?: string; error?: string }) {
  return c.html(AdminColumnCategories(await getColumnCategories(c.env), await categoryUsage(c.env), msg).toString())
}
const catRedirect = (c: any, q: string) => c.redirect(`/admin/column-categories?${q}`)
admin.get('/column-categories', async (c) => {
  const ok = c.req.query('ok'), error = c.req.query('error')
  const MSG: Record<string, string> = {
    added: '카테고리를 추가했습니다.', renamed: '이름을 저장했습니다.', deleted: '카테고리를 삭제했습니다.', moved: '순서를 변경했습니다.',
    slug: 'slug 형식이 올바르지 않습니다 (영문 소문자·숫자·하이픈 2~30자). 한글 이름만으로 변환이 안 되면 slug를 직접 입력해 주세요.',
    dup: '이미 같은 slug의 카테고리가 있습니다.', name: '표기명을 입력해 주세요.', inuse: '칼럼이 사용 중인 카테고리는 삭제할 수 없습니다.',
    notfound: '해당 카테고리를 찾을 수 없습니다.', last: '마지막 남은 카테고리는 삭제할 수 없습니다.',
  }
  return renderCategories(c, { ok: ok ? MSG[ok] : undefined, error: error ? MSG[error] || '처리하지 못했습니다.' : undefined })
})
admin.post('/column-categories/new', async (c) => {
  const form = await c.req.parseBody()
  const name = String(form.name || '').trim().slice(0, 30)
  if (!name) return catRedirect(c, 'error=name')
  const slug = (String(form.slug || '').trim().toLowerCase() || slugifyCategory(name))
  if (!CATEGORY_SLUG_RE.test(slug)) return catRedirect(c, 'error=slug')
  const cats = await getColumnCategories(c.env)
  if (cats.some(x => x.slug === slug)) return catRedirect(c, 'error=dup')
  await saveColumnCategories(c.env, [...cats, { slug, name, sort: cats.length }])
  return catRedirect(c, 'ok=added')
})
admin.post('/column-categories/:slug/rename', async (c) => {
  const form = await c.req.parseBody()
  const name = String(form.name || '').trim().slice(0, 30)
  if (!name) return catRedirect(c, 'error=name')
  const cats = await getColumnCategories(c.env)
  const i = cats.findIndex(x => x.slug === c.req.param('slug'))
  if (i < 0) return catRedirect(c, 'error=notfound')
  cats[i] = { ...cats[i], name }   // 표기명만 변경 — 기존 칼럼의 category slug는 그대로
  await saveColumnCategories(c.env, cats)
  return catRedirect(c, 'ok=renamed')
})
admin.post('/column-categories/:slug/delete', async (c) => {
  const slug = c.req.param('slug')
  const cats = await getColumnCategories(c.env)
  if (!cats.some(x => x.slug === slug)) return catRedirect(c, 'error=notfound')
  if (cats.length <= 1) return catRedirect(c, 'error=last')
  const usage = await categoryUsage(c.env)
  if ((usage[slug] || 0) > 0) return catRedirect(c, 'error=inuse')
  await saveColumnCategories(c.env, cats.filter(x => x.slug !== slug))
  return catRedirect(c, 'ok=deleted')
})
admin.post('/column-categories/:slug/move', async (c) => {
  const form = await c.req.parseBody()
  const dir = String(form.dir) === 'up' ? -1 : 1
  const cats = await getColumnCategories(c.env)
  const i = cats.findIndex(x => x.slug === c.req.param('slug'))
  if (i < 0) return catRedirect(c, 'error=notfound')
  const j = i + dir
  if (j < 0 || j >= cats.length) return catRedirect(c, 'ok=moved')
  ;[cats[i], cats[j]] = [cats[j], cats[i]]
  await saveColumnCategories(c.env, cats.map((x, k) => ({ ...x, sort: k })))
  return catRedirect(c, 'ok=moved')
})

// ── 비포애프터 카테고리 (2026-12-04 권민수 원장 요청: 칼럼 카테고리와 똑같이 추가·이름 변경·삭제·순서) ──
//   R2 data/case-categories.json — 저장본이 없으면 기본값(그동안 고정이던 진료 목록)을 그대로 씀(lib/case-categories.ts)
//   이름 변경은 표기명만 바뀌고 사례의 category slug·주소(/cases?cat=slug)는 그대로
//   사례가 1건이라도 속한 카테고리는 삭제 불가(사례 수를 알려 줌) — 칼럼 카테고리와 같은 규칙
//   저장(POST) 뒤 첫 화면 캐시 삭제는 index.tsx 공통 미들웨어가 처리, /cases 는 캐시하지 않는 화면
async function caseCategoryUsage(env: Bindings): Promise<Record<string, number>> {
  const cases = await listCollection<CaseItem>(env, 'cases')
  const usage: Record<string, number> = {}
  for (const x of cases) usage[x.category] = (usage[x.category] || 0) + 1
  return usage
}
const caseCatRedirect = (c: any, q: string) => c.redirect(`/admin/case-categories?${q}`)
const cleanCatName = (v: any) => String(v || '').replace(/[<>]/g, '').trim().slice(0, 30)
admin.get('/case-categories', async (c) => {
  const ok = c.req.query('ok'), error = c.req.query('error')
  const cats = await getCaseCategories(c.env)
  const MSG: Record<string, string> = {
    added: '카테고리를 추가했습니다.', renamed: '이름을 저장했습니다.', deleted: '카테고리를 삭제했습니다.', moved: '순서를 변경했습니다.',
    slug: 'slug 형식이 올바르지 않습니다 (영문 소문자·숫자·하이픈 2~30자). 한글 이름만으로 변환이 안 되면 slug를 직접 입력해 주세요.',
    dup: '이미 같은 slug의 카테고리가 있습니다.', name: '표기명을 입력해 주세요.',
    notfound: '해당 카테고리를 찾을 수 없습니다.', last: '마지막 남은 카테고리는 삭제할 수 없습니다.',
  }
  let errMsg = error ? MSG[error] || '처리하지 못했습니다.' : undefined
  if (error === 'inuse') {
    const slug = String(c.req.query('slug') || ''), n = Number(c.req.query('n')) || 0
    errMsg = `「${caseCategoryName(slug, cats)}」 카테고리에 사례 ${n}건이 있어 삭제할 수 없습니다. 먼저 해당 사례의 카테고리를 다른 카테고리로 옮겨 주세요.`
  }
  return c.html(AdminCaseCategories(cats, await caseCategoryUsage(c.env), { ok: ok ? MSG[ok] : undefined, error: errMsg }).toString())
})
admin.post('/case-categories/new', async (c) => {
  const form = await c.req.parseBody()
  const name = cleanCatName(form.name)
  if (!name) return caseCatRedirect(c, 'error=name')
  const slug = (String(form.slug || '').trim().toLowerCase() || slugifyCategory(name))
  if (!CATEGORY_SLUG_RE.test(slug)) return caseCatRedirect(c, 'error=slug')
  const cats = await getCaseCategories(c.env)
  if (cats.some(x => x.slug === slug)) return caseCatRedirect(c, 'error=dup')
  await saveCaseCategories(c.env, [...cats, { slug, name, sort: cats.length }])
  return caseCatRedirect(c, 'ok=added')
})
admin.post('/case-categories/:slug/rename', async (c) => {
  const form = await c.req.parseBody()
  const name = cleanCatName(form.name)
  if (!name) return caseCatRedirect(c, 'error=name')
  const cats = await getCaseCategories(c.env)
  const i = cats.findIndex(x => x.slug === c.req.param('slug'))
  if (i < 0) return caseCatRedirect(c, 'error=notfound')
  cats[i] = { ...cats[i], name }   // 표기명만 변경 — 기존 사례의 category slug는 그대로
  await saveCaseCategories(c.env, cats)
  return caseCatRedirect(c, 'ok=renamed')
})
admin.post('/case-categories/:slug/delete', async (c) => {
  const slug = c.req.param('slug')
  const cats = await getCaseCategories(c.env)
  if (!cats.some(x => x.slug === slug)) return caseCatRedirect(c, 'error=notfound')
  if (cats.length <= 1) return caseCatRedirect(c, 'error=last')
  const n = (await caseCategoryUsage(c.env))[slug] || 0
  if (n > 0) return caseCatRedirect(c, `error=inuse&slug=${encodeURIComponent(slug)}&n=${n}`)
  await saveCaseCategories(c.env, cats.filter(x => x.slug !== slug))
  return caseCatRedirect(c, 'ok=deleted')
})
admin.post('/case-categories/:slug/move', async (c) => {
  const form = await c.req.parseBody()
  const dir = String(form.dir) === 'up' ? -1 : 1
  const cats = await getCaseCategories(c.env)
  const i = cats.findIndex(x => x.slug === c.req.param('slug'))
  if (i < 0) return caseCatRedirect(c, 'error=notfound')
  const j = i + dir
  if (j < 0 || j >= cats.length) return caseCatRedirect(c, 'ok=moved')
  ;[cats[i], cats[j]] = [cats[j], cats[i]]
  await saveCaseCategories(c.env, cats.map((x, k) => ({ ...x, sort: k })))
  return caseCatRedirect(c, 'ok=moved')
})

// ── 공지 ──
admin.get('/notices', async (c) => {
  const items = await listCollection<Notice>(c.env, 'notices')
  return c.html(AdminNotices(items, await viewsMap(c.env, 'notice', items)).toString())
})
admin.get('/notices/new', async (c) => {
  const items = await listCollection<Notice>(c.env, 'notices')
  return c.html(AdminNoticeForm(undefined, allActivePopupNotices(items).length).toString())
})
admin.post('/notices/new', async (c) => {
  const form = await c.req.parseBody()
  let image = String(form.image || '') || undefined
  // 파일 업로드 우선 — R2에 저장
  const file = form['imageFile'] as unknown as File
  if (file && typeof file === 'object' && (file as any).size > 0) {
    const ext = (((file as any).name || '').split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
    const key = `uploads/columns/${uid('not_')}.${ext}`
    await r2PutBinary(c.env, key, await (file as any).arrayBuffer(), (file as any).type || 'image/jpeg')
    image = `/${key}`
  }
  const item: Notice = {
    id: uid('not_'), title: String(form.title || ''), body: String(form.body || ''),
    image, pinned: !!form.pinned, createdAt: Date.now(),
    popup: !!form.popup, popupUntil: String(form.popupUntil || '').trim() || undefined,
    popupStart: String(form.popupStart || '').trim() || undefined, popupOrder: popupOrderOf(form.popupOrder),
    ...parsePub(form), previewToken: newPreviewToken(),
  }
  await addToCollection<Notice>(c.env, 'notices', item)
  // 임시저장·비공개·예약이면 수정 화면으로 돌아가 미리보기 링크를 바로 보여 준다
  return c.redirect(isLive(item) ? '/admin/notices' : `/admin/notices/${item.id}/edit?saved=1`)
})
admin.get('/notices/:id/edit', async (c) => {
  const items = await listCollection<Notice>(c.env, 'notices')
  const n = items.find(x => x.id === c.req.param('id'))
  if (!n) return c.notFound()
  // 미리보기 토큰이 없는 예전 공지는 처음 열 때 만든다
  if (!n.previewToken) { n.previewToken = newPreviewToken(); await updateInCollection<Notice>(c.env, 'notices', n.id, { previewToken: n.previewToken }) }
  const msg = c.req.query('saved') ? '저장했습니다. 아래 미리보기 링크로 실제 게시 화면을 확인할 수 있습니다.' : c.req.query('reset') ? '미리보기 주소를 새로 만들었습니다. 이전 주소는 더 이상 열리지 않습니다.' : undefined
  return c.html(AdminNoticeForm(n, allActivePopupNotices(items).length, msg).toString())
})
// 미리보기 주소 새로 만들기 — 예전 주소를 막을 때
admin.post('/notices/:id/preview-reset', async (c) => {
  const id = c.req.param('id')
  const r = await updateInCollection<Notice>(c.env, 'notices', id, { previewToken: newPreviewToken() })
  if (!r) return c.notFound()
  return c.redirect(`/admin/notices/${id}/edit?reset=1`)
})
admin.post('/notices/:id/edit', async (c) => {
  const form = await c.req.parseBody()
  const patch: Partial<Notice> = {
    title: String(form.title || ''), body: String(form.body || ''),
    pinned: !!form.pinned,
    popup: !!form.popup, popupUntil: String(form.popupUntil || '').trim() || undefined,
    popupStart: String(form.popupStart || '').trim() || undefined, popupOrder: popupOrderOf(form.popupOrder),
    ...parsePub(form),
  }
  // 새 파일 업로드 시에만 이미지 교체, 없으면 URL 입력값 반영
  const file = form['imageFile'] as unknown as File
  if (file && typeof file === 'object' && (file as any).size > 0) {
    const ext = (((file as any).name || '').split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
    const key = `uploads/columns/${uid('not_')}.${ext}`
    await r2PutBinary(c.env, key, await (file as any).arrayBuffer(), (file as any).type || 'image/jpeg')
    patch.image = `/${key}`
  } else if (form.image !== undefined) {
    patch.image = String(form.image || '') || undefined
  }
  const saved = await updateInCollection<Notice>(c.env, 'notices', c.req.param('id'), patch)
  if (saved && !saved.previewToken) await updateInCollection<Notice>(c.env, 'notices', saved.id, { previewToken: newPreviewToken() })
  // 아직 공개 전이면 수정 화면에 남아 미리보기로 확인할 수 있게
  return c.redirect(saved && !isLive(saved) ? `/admin/notices/${saved.id}/edit?saved=1` : '/admin/notices')
})
admin.post('/notices/:id/delete', async (c) => {
  await removeFromCollection(c.env, 'notices', c.req.param('id'))
  return c.redirect('/admin/notices')
})

// ── 이벤트 ──
async function uploadEventImage(c: any, form: any): Promise<string | undefined> {
  const file = form['imageFile'] as unknown as File
  if (file && typeof file === 'object' && (file as any).size > 0) {
    const ext = (((file as any).name || '').split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg'
    const key = `uploads/columns/${uid('ev_')}.${ext}`
    await r2PutBinary(c.env, key, await (file as any).arrayBuffer(), (file as any).type || 'image/jpeg')
    return `/${key}`
  }
  return undefined
}

admin.get('/events', async (c) => {
  const items = await listCollection<EventItem>(c.env, 'events')
  return c.html(AdminEvents(items, await viewsMap(c.env, 'event', items)).toString())
})
admin.get('/events/new', (c) => c.html(AdminEventForm().toString()))
admin.post('/events/new', async (c) => {
  const form = await c.req.parseBody()
  const uploaded = await uploadEventImage(c, form)
  const id = uid('ev_')
  await addToCollection<EventItem>(c.env, 'events', {
    id, title: String(form.title || ''), body: String(form.body || ''),
    summary: String(form.summary || '').trim() || undefined,
    image: uploaded || (String(form.image || '').trim() || undefined),
    startDate: String(form.startDate || '').trim() || undefined,
    endDate: String(form.endDate || '').trim() || undefined,
    pinned: !!form.pinned, createdAt: Date.now(), ...parsePub(form),
  })
  notifyIfLive(c, parsePub(form), `/events/${id}`, '/events')
  return c.redirect('/admin/events')
})
admin.get('/events/:id/edit', async (c) => {
  const items = await listCollection<EventItem>(c.env, 'events')
  const ev = items.find(x => x.id === c.req.param('id'))
  if (!ev) return c.notFound()
  return c.html(AdminEventForm(ev).toString())
})
admin.post('/events/:id/edit', async (c) => {
  const form = await c.req.parseBody()
  const patch: Partial<EventItem> = {
    title: String(form.title || ''), body: String(form.body || ''),
    summary: String(form.summary || '').trim() || undefined,
    startDate: String(form.startDate || '').trim() || undefined,
    endDate: String(form.endDate || '').trim() || undefined,
    pinned: !!form.pinned, ...parsePub(form),
  }
  const uploaded = await uploadEventImage(c, form)
  if (uploaded) patch.image = uploaded
  else if (form.image !== undefined) patch.image = String(form.image || '').trim() || undefined
  await updateInCollection<EventItem>(c.env, 'events', c.req.param('id'), patch)
  notifyIfLive(c, patch, `/events/${c.req.param('id')}`, '/events')
  return c.redirect('/admin/events')
})
admin.post('/events/:id/delete', async (c) => {
  await removeFromCollection(c.env, 'events', c.req.param('id'))
  return c.redirect('/admin/events')
})

// ── 비급여 수가 관리 (항목별 공개/비공개 토글) ──
admin.get('/pricing', async (c) => {
  const table = await loadPriceTable(c.env)
  return c.html(AdminPricing(table, c.req.query('saved') === '1').toString())
})
admin.post('/pricing', async (c) => {
  const form = await c.req.parseBody()
  let parsed: any = []
  try { parsed = JSON.parse(String(form.data || '[]')) } catch { parsed = [] }
  const clean: PriceGroup[] = (Array.isArray(parsed) ? parsed : []).map((g: any) => ({
    category: String(g?.category || '').trim(),
    icon: String(g?.icon || 'tooth').trim() || 'tooth',
    note: String(g?.note || '').trim() || undefined,
    rows: (Array.isArray(g?.rows) ? g.rows : []).map((r: any) => ({
      item: String(r?.item || '').trim(),
      type: String(r?.type || '').trim() || undefined,
      price: String(r?.price || '').trim(),
      published: r?.published !== false,
    })).filter((r: any) => r.item || r.price),
  })).filter((g) => g.category && g.rows.length)
  await savePriceTable(c.env, clean)
  c.executionCtx.waitUntil(notifySearchEngines('/pricing', '/pricing'))
  return c.redirect('/admin/pricing?saved=1')
})

// 게시 상태·예약 발행 폼 값 → 저장 필드 (status 없음 = 게시)
function parsePub(form: any): { status?: 'draft' | 'private'; publishAt?: number } {
  const v = String(form.pubStatus || 'public')
  const status = v === 'draft' ? 'draft' : v === 'private' ? 'private' : undefined
  return { status, publishAt: kstInputToMs(form.publishAt) }
}
// 지금 공개된 항목만 검색엔진에 통보 (예약·임시저장·비공개는 제외)
function notifyIfLive(c: any, item: any, path: string, list: string) {
  if (isLive(item)) c.executionCtx.waitUntil(notifySearchEngines(path, list))
}
function popupOrderOf(v: any): number | undefined {
  const n = parseInt(String(v ?? '').trim(), 10)
  return isFinite(n) && n > 0 ? Math.min(n, 99) : undefined
}

// ── 진료일정 ──
function shiftYm(ym: string, n: number) {
  const [y, m] = ym.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}
admin.get('/schedule', async (c) => {
  const ym = validYm(c.req.query('ym')) ? String(c.req.query('ym')) : kstYm()
  const empty = Number(c.req.query('empty') || 0)
  const msg = c.req.query('ok') ? '저장했습니다. 달력 이미지와 진료일정 페이지에 바로 반영됩니다.' + (empty > 0 ? ` (직접 입력 문구가 비어 있던 ${empty}일은 기본값으로 저장했습니다.)` : '') : undefined
  return c.html(AdminSchedule(await getSchedule(c.env), ym, shiftYm(ym, -1), shiftYm(ym, 1), msg).toString())
})
admin.post('/schedule', async (c) => {
  const ym = validYm(c.req.query('ym')) ? String(c.req.query('ym')) : kstYm()
  const form = await c.req.parseBody()
  const sc = await getSchedule(c.env)
  let empty = 0
  for (const d of daysInMonth(ym)) {
    const v = String(form[`d_${d}`] || '') as DayState
    if (v === 'custom') {
      // 직접 입력(2026-11-13): 문구 필수, 시간은 선택(비우면 종일 휴진)
      const cu = cleanCustom(form[`cl_${d}`], form[`cf_${d}`], form[`ct_${d}`])
      if (cu) { sc.days[d] = 'custom'; sc.customs[d] = cu } else { delete sc.days[d]; delete sc.customs[d]; empty++ }
      continue
    }
    delete sc.customs[d]
    if (!DAY_STATES.includes(v) || v === defaultState(d)) delete sc.days[d]
    else sc.days[d] = v
  }
  const note = String(form.note || '').trim().slice(0, 60)
  if (note) sc.notes[ym] = note; else delete sc.notes[ym]
  sc.popupMonths = sc.popupMonths.filter(x => x !== ym)
  if (form.popup) sc.popupMonths.push(ym)
  // 달 배경 이미지 (2026-11-09) — 브라우저가 1050×1485 JPEG 로 줄여 data URL 로 보낸다(원본 수 MB → 수백 KB)
  const bgData = String(form.bgData || '')
  const oldBg = sc.bgs[ym]
  if (form.bgRemove || bgData) delete sc.bgs[ym]
  const bm = bgData.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/)
  if (bm && bm[2].length < 4_000_000) {
    const bin = atob(bm[2]); const buf = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i)
    const key = `schedule/bg/${ym}-${Date.now().toString(36)}.${bm[1] === 'image/png' ? 'png' : bm[1] === 'image/webp' ? 'webp' : 'jpg'}`
    await r2PutBinary(c.env, key, buf.buffer, bm[1])
    sc.bgs[ym] = key
  }
  if (oldBg && oldBg !== sc.bgs[ym]) await r2Delete(c.env, oldBg).catch(() => {})
  await saveSchedule(c.env, sc)
  return c.redirect(`/admin/schedule?ym=${ym}&ok=1${empty ? `&empty=${empty}` : ''}`)
})
// 달력 PNG 업로드 — 관리자 화면이 저장 직후 SVG 를 캔버스로 그려 PNG 로 올린다(Workers 에는 한글 글꼴·래스터라이저가 없어 브라우저에서 변환)
admin.post('/schedule/png', async (c) => {
  const ym = String(c.req.query('ym') || ''), v = String(c.req.query('v') || '')
  if (!validYm(ym)) return c.json({ ok: false, error: 'ym' }, 400)
  const sc = await getSchedule(c.env)
  const ver = scheduleVersion(sc, ym)
  if (v !== ver) return c.json({ ok: false, error: '달력이 그사이 바뀌었습니다. 새로고침 후 다시 시도해 주세요.' }, 409)
  const buf = await c.req.arrayBuffer()
  const sig = new Uint8Array(buf.slice(0, 8))
  if (buf.byteLength < 1000 || buf.byteLength > 12_000_000 || sig[0] !== 0x89 || sig[1] !== 0x50) return c.json({ ok: false, error: 'PNG 파일이 아닙니다.' }, 400)
  const prev = sc.pngs[ym]
  await r2PutBinary(c.env, `schedule/png/${ym}-${ver}.png`, buf, 'image/png')
  sc.pngs[ym] = ver
  await saveSchedule(c.env, sc)
  if (prev && prev !== ver) await r2Delete(c.env, `schedule/png/${ym}-${prev}.png`).catch(() => {})
  return c.json({ ok: true, url: `/schedule/${ym}.png?v=${ver}` })
})

// ── 알림 설정 ──
async function readNotifyForm(c: any) {
  const form = await c.req.parseBody()
  const emails = String(form.emails || '').split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(x => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)).slice(0, 10)
  const st = {
    emails,
    telegramToken: String(form.telegramToken || '').trim() || undefined,
    telegramChatId: String(form.telegramChatId || '').trim() || undefined,
    remindOn: !!form.remindOn,
    remindHours: Math.min(48, Math.max(1, parseInt(String(form.remindHours || '2'), 10) || 2)),
  }
  await saveNotifySettings(c.env, st)
  return st
}
admin.get('/settings', async (c) => {
  const MSG: Record<string, string> = { saved: '저장했습니다.', test: '저장하고 시험 알림을 보냈습니다. 메일함(스팸함 포함)과 텔레그램을 확인해 주세요.', found: '채팅 ID를 찾아 저장했습니다.', notfound: '채팅 ID를 찾지 못했습니다. 봇 대화방에서 메시지를 한 번 보낸 뒤 다시 눌러 주세요.' }
  return c.html(AdminSettings(await getNotifySettings(c.env), MSG[c.req.query('ok') || ''] || undefined).toString())
})
admin.post('/settings', async (c) => { await readNotifyForm(c); return c.redirect('/admin/settings?ok=saved') })
admin.post('/settings/test', async (c) => {
  await readNotifyForm(c)
  await notifyNewReservation(c.env, { name: '[시험] 알림 확인', phone: '010-0000-0000', treatment: '시험 발송', date: '', timeslot: '', message: '알림 설정 화면에서 보낸 시험 알림입니다. 실제 예약이 아닙니다.', source: '시험', createdAt: Date.now() })
  return c.redirect('/admin/settings?ok=test')
})
admin.post('/settings/telegram-find', async (c) => {
  const st = await readNotifyForm(c)
  if (!st.telegramToken) return c.redirect('/admin/settings?ok=notfound')
  const r: any = await fetch(`https://api.telegram.org/bot${st.telegramToken}/getUpdates`).then(x => x.json()).catch(() => null)
  const upd = (r?.result || []).reverse().find((u: any) => u?.message?.chat?.id || u?.my_chat_member?.chat?.id)
  const id = upd?.message?.chat?.id || upd?.my_chat_member?.chat?.id
  if (!id) return c.redirect('/admin/settings?ok=notfound')
  await saveNotifySettings(c.env, { ...st, telegramChatId: String(id) })
  await sendTelegram({ ...st, telegramChatId: String(id) }, '✅ 365올케어치과 예약 알림이 연결되었습니다.')
  return c.redirect('/admin/settings?ok=found')
})

function slugify(s: string): string {
  return s.toLowerCase().replace(/[^\w가-힣]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'post-' + Date.now().toString(36)
}

// §S20②: relatedSlugs 체크박스 → 배열 (단일 선택 시 문자열로 오는 케이스 흡수, 최대 3개)
function parseRelatedSlugs(raw: any): string[] | undefined {
  const arr = (Array.isArray(raw) ? raw : raw != null ? [raw] : [])
    .map((s: any) => String(s).trim()).filter(Boolean)
  return arr.length ? arr.slice(0, 3) : undefined
}

function parseKeywords(raw: any): string[] | undefined {
  const arr = String(raw || '').split(',').map(s => s.trim()).filter(Boolean)
  return arr.length ? arr.slice(0, 20) : undefined
}

function parseFaqs(raw: any): { q: string; a: string }[] | undefined {
  try {
    const arr = JSON.parse(String(raw || '[]'))
    if (!Array.isArray(arr)) return undefined
    const clean = arr
      .map((f: any) => ({ q: String(f?.q || '').trim(), a: String(f?.a || '').trim() }))
      .filter((f: { q: string; a: string }) => f.q && f.a)
    return clean.length ? clean.slice(0, 30) : undefined
  } catch { return undefined }
}

// ── 시드 데이터 초기화 (최초 1회) ──
export async function ensureSeed(env: Bindings) {
  const cols = await listCollection<Column>(env, 'columns')
  if (cols.length === 0) await saveCollection(env, 'columns', SEED_COLUMNS)
  const nots = await listCollection<Notice>(env, 'notices')
  if (nots.length === 0) await saveCollection(env, 'notices', SEED_NOTICES)
  const evs = await listCollection<EventItem>(env, 'events')
  if (evs.length === 0) await saveCollection(env, 'events', SEED_EVENTS)
}
