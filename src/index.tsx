import { Hono } from 'hono'
import { html, raw } from 'hono/html'
import { HomePage } from './pages/home'
import { TreatmentsIndex, TreatmentDetail } from './pages/treatments'
import { FaqPage } from './pages/faq'
import { DoctorsIndex, DoctorDetail } from './pages/doctors'
import { CasesPage, CaseItem, CaseDetailPage, caseColumnCats } from './pages/cases'
import { LoginPage, RegisterPage, MyPage } from './pages/auth'
import { ReservationPage } from './pages/reservation'
import { EncyclopediaPage, EncyclopediaDetailPage } from './pages/encyclopedia'
import { ENCYCLOPEDIA_MERGED } from './data/encyclopedia-terms'
import { ColumnIndex, ColumnDetail, Column, COLUMN_PER } from './pages/column'
import { getColumnCategories } from './lib/column-categories'
import { getCaseCategories } from './lib/case-categories'
import { NoticeIndex, NoticeDetail, Notice, allActivePopupNotices, popupOrd, PREVIEW_TOKEN_RE } from './pages/notice'
import { EventIndex, EventDetail, EventItem, popupEvents } from './pages/event'
import { MissionPage, DirectionsPage, PricingPage } from './pages/static-pages'
import { SeoHealthPage } from './pages/seo-health'
import { Page } from './components/page'
import { Bindings, getMember, setMemberSession, clearSession, hashPassword, verifyPassword, isBot } from './lib/auth'
import { listCollection, listPublic, addToCollection, uid, r2GetBinary, r2Head, trackView, getViews, isLive } from './lib/store'
import { toYmd } from './data/content-dates'
import { CLINIC, treatmentForColumnCategory, getDoctor } from './data/clinic'
import { answerSummary } from './lib/column-seo'
import { edgeHtml, purgeColumnPages, purgeHome, HOME_HTML_TTL } from './lib/edge-cache'
import { admin, ensureSeed } from './routes/admin'
import { isValidStatsKey } from './routes/stats'
import { sitemap, robotsTxt, llmsTxt, rssFeed, AreaPage } from './routes/seo'
import { aiTxt, ogImageSvg, resolveOg } from './lib/seo-engine'
import { INDEXNOW_KEY } from './lib/indexnow'
import { loadPriceTable, publicTable } from './lib/pricing'
import { HANDOVER_DOC_B64 } from './lib/handover-doc'
import { notifyNewReservation, remindPendingReservations } from './lib/notify'
import { getSchedule, calendarSvg, validYm, kstYm, kstYmd, closedDates, hasMonth, scheduleVersion, upcomingStates, upcomingCustoms, scheduleBgDataUri, daysInMonth, stateOf, customHours, CAL_W, CAL_H, type Schedule } from './lib/schedule'
import { PageHero } from './components/page'
import { enabledProviders, oauthStart, oauthCallback, socialButtons, type Provider } from './lib/oauth'
import { isGoogleCrawler, isGoogleHiddenPath, GOOGLE_HIDE_HEADER } from './lib/google-hide'

const app = new Hono<{ Bindings: Bindings }>()

// 구글 전용 검색 제외 (맨 바깥 미들웨어) — 구글 크롤러 + 대상 구역(백과·지역 조합) + 200 HTML 일 때만
// X-Robots-Tag: googlebot: noindex. 그 밖의 요청은 응답이 그대로다. 대상·되돌리는 방법: lib/google-hide.ts
app.use('*', async (c, next) => {
  await next()
  if (!isGoogleCrawler(c.req.header('User-Agent'))) return
  if (c.res.status !== 200 || !isGoogleHiddenPath(new URL(c.req.url).pathname)) return
  if (!(c.res.headers.get('Content-Type') || '').toLowerCase().includes('text/html')) return
  c.header('X-Robots-Tag', GOOGLE_HIDE_HEADER)
})

// 동적 HTML 응답에도 기본 헤더 적용 (_headers는 정적 자산에만 적용됨).
app.use('*', async (c, next) => {
  await next()
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('X-Frame-Options', 'SAMEORIGIN')
  c.header('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (new URL(c.req.url).protocol === 'https:') {
    c.header('Strict-Transport-Security', 'max-age=31536000')
  }
})

// www·pages.dev 프로덕션 별칭 → 본 도메인 301 통합 (네이버 권장: canonical보다 301을 우선)
// 배포별 미리보기(<hash>.allcare-dental.pages.dev)는 검증용으로 그대로 둠 (2026-10-08)
app.use('*', async (c, next) => {
  const url = new URL(c.req.url)
  if (url.hostname === 'www.allcaredc.kr' || url.hostname === 'allcare-dental.pages.dev') {
    url.hostname = 'allcaredc.kr'
    return c.redirect(url.toString(), 301)
  }
  return next()
})

// 시드 초기화 미들웨어 (한 번만)
let seeded = false
app.use('*', async (c, next) => {
  if (!seeded) { try { await ensureSeed(c.env); seeded = true } catch {} }
  return next()
})

// ════════════════ 관리자 라우트 ════════════════
// 주소창에 /admin/ (끝 슬래시)를 입력해도 정상 동작하도록 정규화
app.get('/admin/', (c) => c.redirect('/admin'))
// 칼럼·칼럼 카테고리 저장(POST) 성공 후 → 공개 칼럼 엣지 캐시 즉시 삭제 (현재 데이터센터)
app.use('/admin/*', async (c, next) => {
  await next()
  const path = new URL(c.req.url).pathname
  if (c.req.method !== 'POST' || !/^\/admin\/column(s|-categories)(\/|$)/.test(path) || c.res.status >= 400) return
  if ((c.res.headers.get('Location') || '').includes('/admin/login')) return // 미인증 요청은 무시
  const purge = (async () => {
    const [cols, cats] = await Promise.all([listCollection<Column>(c.env, 'columns'), getColumnCategories(c.env)])
    const pub = cols.filter(x => x.published)
    await purgeColumnPages(cols.map(x => x.slug), cats.map(x => x.slug), Math.ceil(pub.length / COLUMN_PER), new URL(c.req.url).origin)
  })().catch(() => {})
  try { c.executionCtx.waitUntil(purge) } catch { await purge }
})
// 관리자에서 무엇이든 저장(POST 등)하면 첫 화면 엣지 캐시 삭제 — 공지 팝업·진료일정 팝업이 바로 보이게 (2026-11-17)
app.use('/admin/*', async (c, next) => {
  await next()
  if (c.req.method === 'GET' || c.req.method === 'HEAD' || c.res.status >= 400) return
  const path = new URL(c.req.url).pathname
  if (path === '/admin/login' || path === '/admin/logout') return
  if ((c.res.headers.get('Location') || '').includes('/admin/login')) return // 미인증 요청은 무시
  const purge = purgeHome(new URL(c.req.url).origin).catch(() => {})
  try { c.executionCtx.waitUntil(purge) } catch { await purge }
})
app.route('/admin', admin)

// ════════════════ SEO 파일 ════════════════
const TXT = 'text/plain; charset=utf-8'
const SEO_CACHE = 'public, max-age=3600'
// 치료사례집 웹뷰어는 public/casebook/ 정적 자산(_routes exclude /casebook/*). 슬래시 없는 주소만 워커가 받아 보정 — 뷰어가 상대경로라 필수
app.get('/casebook', (c) => c.redirect('/casebook/', 301))
// 2026-11-12 원장 제안(사이트맵 구성): 구글 크롤러에는 구글에만 가린 구역(백과·지역 조합)을 뺀 사이트맵을 준다.
//   → 서치 콘솔 '제출된 URL에 noindex' 경고가 사라지고, 구글은 홈·진료·의료진·칼럼·사례 주소만 받는다.
//   네이버·Bing·브라우저 응답은 그대로(전체 주소). 되돌리기: google-hide.ts 의 GOOGLE_HIDE_ENABLED = false.
app.get('/sitemap.xml', async (c) => {
  let xml = await sitemap(c.env)
  if (isGoogleCrawler(c.req.header('user-agent'))) {
    xml = xml.replace(/\s*<url>\s*<loc>([^<]+)<\/loc>[\s\S]*?<\/url>/g, (block, loc) => {
      try { return isGoogleHiddenPath(new URL(loc).pathname) ? '' : block } catch { return block }
    })
  }
  return c.body(xml, 200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': SEO_CACHE, 'Vary': 'User-Agent' })
})
app.get('/robots.txt', (c) => c.body(robotsTxt(), 200, { 'Content-Type': TXT, 'Cache-Control': 'public, max-age=86400' }))
// §S20⑧: RSS 피드 — 칼럼·공지 자동 갱신 (네이버 서치어드바이저 RSS 제출용)
app.get('/rss.xml', async (c) => c.body(await rssFeed(c.env), 200, { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': SEO_CACHE }))
app.get('/feed', (c) => c.redirect('/rss.xml', 301))
// IndexNow 키 검증 파일 (빙/네이버가 소유권 확인용으로 요청)
app.get(`/${INDEXNOW_KEY}.txt`, (c) => c.body(INDEXNOW_KEY, 200, { 'Content-Type': TXT, 'Cache-Control': 'public, max-age=86400' }))
// Claude Code(외부 작업)가 등록한 IndexNow 키 파일도 병행 서빙 — _routes.json이 루트 정적파일을 워커로 보내므로 명시 라우트 필요
app.get('/5ef0a873577149fb9640ac78183136ff.txt', (c) => c.body('5ef0a873577149fb9640ac78183136ff', 200, { 'Content-Type': TXT, 'Cache-Control': 'public, max-age=86400' }))
// 네이버 서치어드바이저 HTML 파일 소유확인 (메타태그 방식과 병행)
app.get('/naver22a12bf996862862e0b64978f42923d9.html', (c) =>
  c.body('naver-site-verification: naver22a12bf996862862e0b64978f42923d9.html', 200, { 'Content-Type': 'text/html; charset=utf-8' }))
// 원장 칼럼 목록(llms.txt) / 칼럼별 핵심 답변(llms-full.txt) — 공개 글만, R2 실패 시 생략
async function llmsColumns(env: any, full: boolean): Promise<string> {
  try {
    const cols = (await listPublic<Column>(env, 'columns')).filter(x => x.published)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    if (!cols.length) return ''
    const base = `https://${CLINIC.domain}`
    return `\n## 원장 칼럼 (의료진 작성·감수, ${cols.length}편)\n` + cols.map(x => {
      const doc = getDoctor(x.author)
      const line = `- [${x.title}](${base}/column/${x.slug})${doc ? ` — ${doc.name} ${doc.role}` : ''}`
      return full ? `${line}\n  ${answerSummary(x.body, x.excerpt)}` : line
    }).join('\n') + '\n'
  } catch { return '' }
}
// llms 표준 사실 블록의 '주요 비급여 진료비' = /pricing 과 같은 공개 표(비공개 행 제외). 저장일 = R2 편집본 저장 시각(없으면 생략). 읽기 전용.
async function llmsFacts(env: any) {
  try {
    const prices = publicTable(await loadPriceTable(env))
    let pricingSaved = ''
    try { pricingSaved = toYmd((await r2Head(env, 'data/pricing.json'))?.uploaded) } catch {}
    return { prices, pricingSaved }
  } catch { return {} }
}
app.get('/llms.txt', async (c) => c.body(llmsTxt(false, await llmsFacts(c.env)) + await llmsColumns(c.env, false), 200, { 'Content-Type': TXT, 'Cache-Control': SEO_CACHE }))
app.get('/llms-full.txt', async (c) => c.body(llmsTxt(true, await llmsFacts(c.env)) + await llmsColumns(c.env, true), 200, { 'Content-Type': TXT, 'Cache-Control': SEO_CACHE }))
app.get('/ai.txt', (c) => c.body(aiTxt(), 200, { 'Content-Type': TXT, 'Cache-Control': 'public, max-age=86400' }))
// 납품 안내서 (비공개 — noindex, sitemap 미포함). 원장님 전달용.
app.get('/handover-allcare-2026.html', (c) => {
  const bin = atob(HANDOVER_DOC_B64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const htmlStr = new TextDecoder('utf-8').decode(bytes)
  return c.body(htmlStr, 200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'private, max-age=300' })
})

// 동적 OG 이미지 (edge SVG 생성) — /og/treatment/implant.svg, /og/enc/dental-implant.svg
app.get('/og/:type/:file', (c) => {
  const type = c.req.param('type')
  const slug = c.req.param('file').replace(/\.svg$/, '')
  const data = resolveOg(type, slug)
  if (!data) return c.notFound()
  const svg = ogImageSvg(data.theme, data.title, data.subtitle)
  return c.body(svg, 200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' })
})

// SEO/AEO 슈퍼머신 자가진단 대시보드
app.get('/seo-health', (c) => c.html(SeoHealthPage().toString()))

// ════════════════ 공개 페이지 ════════════════
app.get('/', (c) => edgeHtml(c, async () => {
  const [notices, events] = await Promise.all([listPublic<Notice>(c.env, 'notices'), listPublic<EventItem>(c.env, 'events')])
  // 팝업 공지 + '상단 고정' 이벤트(진행 기간 안) — 2026-12-04 권민수 원장 '이벤트 고정 시 팝업이 안 뜸'
  //   공지와 같은 규칙으로 한 줄 세움: 노출 순서 숫자 → 고정 → 최신. 고정 이벤트는 순서 없는 고정 항목
  const pops: { id: string; title: string; body: string; image?: string; href?: string; poster?: boolean; kind?: 'event' }[] = [
    ...allActivePopupNotices(notices).map(p => ({ id: p.id, title: p.title, body: p.body, image: p.image, ord: popupOrd(p), pinned: !!p.pinned, at: p.createdAt })),
    ...popupEvents(events).map(e => ({ id: e.id, title: e.title, body: e.summary || e.body, image: e.image, href: `/events/${encodeURIComponent(e.id)}`, kind: 'event' as const, ord: 9999, pinned: true, at: e.createdAt })),
  ].sort((a, b) => a.ord - b.ord || Number(b.pinned) - Number(a.pinned) || b.at - a.at)
    .map(({ ord, pinned, at, ...p }) => p)
  // 진료일정 팝업 (관리자 '진료일정'에서 이 달을 팝업으로 지정한 경우, 그 달 동안 맨 앞에)
  try {
    const sc = await getSchedule(c.env), ym = kstYm()
    if (sc.popupMonths.includes(ym)) {
      const m = Number(ym.slice(5))
      // 세로형 달력은 이미지만 크게 보여 주는 포스터 카드(본문 중복 제거, 화면 높이 90% 안에 들어가게)
      pops.unshift({ id: `sched-${ym}-${scheduleVersion(sc, ym)}`, title: `${m}월 진료일정`, body: sc.notes[ym] || `${m}월 진료일정을 참고하여 내원 부탁드립니다. 휴진일과 야간진료일을 확인해 주세요.`, image: `/schedule/${ym}.svg?v=${scheduleVersion(sc, ym)}`, href: '/schedule', poster: true })
    }
  } catch {}
  return HomePage(pops.slice(0, 5)).toString()
}, undefined, HOME_HTML_TTL))

// ── 진료일정 (관리자 입력 → 자동 달력) ──
// 달력 이미지 대체 문구: 휴진일·직접 입력한 날(단축진료 등)을 글로도 읽히게 (2026-11-13)
function scheduleAlt(sc: Schedule, ym: string): string {
  const m = Number(ym.slice(5)), closed: string[] = [], special: string[] = []
  for (const d of daysInMonth(ym)) {
    const st = stateOf(sc, d), day = Number(d.slice(8))
    if (st === 'closed') closed.push(`${day}일`)
    else if (st === 'custom') {
      const cu = sc.customs[d], h = customHours(cu)
      special.push(`${day}일 ${cu.label}${h ? `(${cu.from}~${cu.to})` : ''}`)
    }
  }
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  return esc(`${m}월 진료일정 — 휴진일·야간진료일 달력` + (closed.length ? ` · 휴진: ${closed.join(', ')}` : '') + (special.length ? ` · ${special.join(', ')}` : ''))
}
app.get('/schedule', async (c) => {
  const sc = await getSchedule(c.env)
  const months = [kstYm(), kstYm(1)].filter(ym => ym === kstYm() || hasMonth(sc, ym))
  const body = html`
  ${PageHero({ crumb: [{ name: '홈', url: '/' }, { name: '진료일정', url: '/schedule' }], title: '진료일정', desc: '이달의 휴진일과 야간진료일을 안내해 드립니다. 일요일은 격주로 진료합니다.' })}
  <section class="section"><div class="container" style="max-width:860px;display:grid;gap:28px;justify-items:center">
    ${raw(months.map(ym => `<figure style="margin:0;width:100%;max-width:560px"><img src="/schedule/${ym}.svg?v=${scheduleVersion(sc, ym)}" alt="${scheduleAlt(sc, ym)}" width="${CAL_W}" height="${CAL_H}" style="width:100%;height:auto;border-radius:6px;box-shadow:0 10px 30px rgba(6,39,65,.12)"></figure>`).join(''))}
    <p style="font-size:14px;color:var(--gray-600);text-align:center">진료시간: ${CLINIC.hours.map(h => `${h.day.replace('요일', '')} ${h.time}`).join(' · ')}<br>${CLINIC.lunchNote}</p>
    <a href="/reservation" class="btn btn-primary">예약 문의하기</a>
  </div></section>`
  return c.html(Page({ title: '진료일정 · 휴진일 안내 | 365올케어치과', description: '365올케어치과 이달의 휴진일·야간진료일 달력입니다. 월·화·목 야간진료, 토·일·공휴일 오전 진료.', path: '/schedule' }, body).toString())
})
app.get('/schedule/:file', async (c) => {
  const m = c.req.param('file').match(/^(\d{4}-\d{2})\.(svg|png)$/)
  if (!m || !validYm(m[1])) return c.notFound()
  const ym = m[1], sc = await getSchedule(c.env)
  const dl = c.req.query('dl') ? { 'Content-Disposition': `attachment; filename="allcaredc-schedule-${ym}.${m[2]}"` } : {}
  if (m[2] === 'png') {
    // PNG 는 관리자 화면이 저장 직후 브라우저에서 SVG→PNG 로 그려 올린 파일. 현재 달력 버전과 같을 때만 내보낸다.
    const ver = scheduleVersion(sc, ym)
    const obj = sc.pngs[ym] === ver ? await r2GetBinary(c.env, `schedule/png/${ym}-${ver}.png`) : null
    if (!obj) return c.text('PNG가 아직 만들어지지 않았습니다. 관리자 > 진료일정에서 저장하면 자동으로 만들어집니다.', 404)
    return c.body(obj.body as any, 200, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300', ...dl })
  }
  const bg = await scheduleBgDataUri(c.env, sc, ym)
  return c.body(calendarSvg(sc, ym, bg), 200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=300', ...dl })
})
app.get('/api/schedule', async (c) => {
  const sc = await getSchedule(c.env)
  const today = kstYmd()
  // days: 오늘부터 3주간 날짜별 상태(진료·야간·공휴일·휴진) — 헤더 '진료중' 표시가 휴진일·공휴일을 반영하도록
  // custom: 직접 입력한 날의 문구·시간(2026-11-13) — 시간이 없으면 종일 휴진
  return c.json({ closed: closedDates(sc).filter(d => d >= today), days: upcomingStates(sc, 21), custom: upcomingCustoms(sc, 21) }, 200, { 'Cache-Control': 'public, max-age=300' })
})
app.get('/mission', (c) => c.html(MissionPage().toString()))
app.get('/directions', (c) => c.html(DirectionsPage().toString()))
app.get('/pricing', async (c) => {
  const groups = publicTable(await loadPriceTable(c.env))
  return c.html(PricingPage(groups).toString())
})
app.get('/faq', (c) => c.html(FaqPage().toString()))
app.get('/reservation', (c) => c.html(ReservationPage().toString()))
app.get('/encyclopedia', (c) => c.html(EncyclopediaPage().toString()))
app.get('/encyclopedia/:slug', (c) => {
  const merged = ENCYCLOPEDIA_MERGED[c.req.param('slug')]
  if (merged) return c.redirect(`/encyclopedia/${merged}`, 301)
  const page = EncyclopediaDetailPage(c.req.param('slug'))
  return page ? c.html(page.toString()) : c.notFound()
})

// 진료
app.get('/treatments', (c) => c.html(TreatmentsIndex().toString()))
app.get('/treatments/:slug', async (c) => {
  // §S20④: 같은 분야 최신 칼럼 3개를 진료 페이지 하단에 노출
  const cols = await listPublic<Column>(c.env, 'columns')
  // 같은 진료 최신 진료사례 3건 → 개별 사례 페이지로 인링크
  let txCases: { id: string; title: string }[] = []
  try {
    txCases = (await listPublic<CaseItem>(c.env, 'cases')).filter(x => x.category === c.req.param('slug'))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 3)
      .map(x => ({ id: x.id, title: (x.title || '').trim() || '진료 사례' }))
  } catch {}
  const page = TreatmentDetail(c.req.param('slug'), cols, await getColumnCategories(c.env), txCases)
  return page ? c.html(page.toString()) : c.notFound()
})

// 의료진
const DOCTOR_SLUG_REDIRECTS: Record<string, string> = {
  'doctor-integrated': 'kwon-minsoo', // 통합치의학과 전문의 → 권민수 대표원장 (2026-09-09 원장 요청, 기존 권종진 연결 수정)
  'doctor-prostho': 'bae-suhyeon',     // 보철과 placeholder → 배수현 보철과 원장
  'kwon-minsu': 'kwon-minsoo',         // 영문 표기 통일(Minsoo Kwon) → 구 URL 검색 색인 보호용 301
}
app.get('/doctors', (c) => c.html(DoctorsIndex().toString()))
app.get('/doctors/:slug', (c) => {
  const slug = c.req.param('slug')
  const moved = DOCTOR_SLUG_REDIRECTS[slug]
  if (moved) return c.redirect(`/doctors/${moved}`, 301)
  const page = DoctorDetail(slug)
  return page ? c.html(page.toString()) : c.notFound()
})

// 지역 SEO
app.get('/area/:combo', (c) => {
  const page = AreaPage(c.req.param('combo'))
  return page ? c.html(page.toString()) : c.notFound()
})

// ── 칼럼 ──
app.get('/column', (c) => edgeHtml(c, async () => {
  const [cols, cats] = await Promise.all([listPublic<Column>(c.env, 'columns'), getColumnCategories(c.env)])
  // §S20⑤: ?cat= 카테고리 필터 — 비포애프터/진료 페이지에서 역링크 진입
  const page = Math.max(1, parseInt(c.req.query('page') || '1') || 1)
  return ColumnIndex(cols, c.req.query('cat'), cats, page).toString()
}))
app.get('/column/:slug', (c) => {
  const bot = isBot(c.req.header('User-Agent'))
  // 조회수는 응답 뒤(waitUntil)에 기록 — 화면 숫자는 엣지 캐시 주기(5분) 단위로 갱신
  const countView = (id: string) => trackView(c.env, 'column', id, bot)
  return edgeHtml(c, async () => {
    const [cols, cats] = await Promise.all([listPublic<Column>(c.env, 'columns'), getColumnCategories(c.env)])
    const col = cols.find(x => x.slug === c.req.param('slug') && x.published)
    if (!col) return null
    // §S20②: 전체 칼럼 전달 → '함께 보면 좋은 글' 3카드 / 같은 진료 진료사례 3건(개별 URL)
    const tx = treatmentForColumnCategory(col.category, cats)
    const noCases: { id: string; title: string }[] = []
    const [views, relCases] = await Promise.all([
      getViews(c.env, 'column', col.id).then(v => v + (bot ? 0 : 1)).catch(() => 0),
      tx ? listPublic<CaseItem>(c.env, 'cases').then(all => all.filter(x => x.category === tx.slug)
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 3)
        .map(x => ({ id: x.id, title: (x.title || '').trim() || `${tx.name} 치료 사례` }))).catch(() => noCases)
        : Promise.resolve(noCases),
    ])
    try { c.executionCtx.waitUntil(countView(col.id).catch(() => {})) } catch {}
    return { html: ColumnDetail(col, views, cols, cats, relCases).toString(), tag: col.id }
  }, (id) => countView(id))
})

// ── 공지 ──
app.get('/notice', async (c) => {
  const notices = await listPublic<Notice>(c.env, 'notices')
  return c.html(NoticeIndex(notices).toString())
})
// 공지 미리보기 (2026-11-13 권민수 원장 Figma 3번) — 임시저장·비공개·예약 글을 로그인 없이 링크로 확인.
// 목록·사이트맵·검색엔진에는 안 나온다(noindex 메타 + X-Robots-Tag, 캐시 안 함). 게시된 글이면 실제 주소로 넘긴다.
app.get('/notice/preview/:token', async (c) => {
  const t = c.req.param('token')
  if (!PREVIEW_TOKEN_RE.test(t)) return c.notFound()
  const n = (await listCollection<Notice>(c.env, 'notices')).find(x => x.previewToken === t)
  if (!n) return c.notFound()
  if (isLive(n)) return c.redirect(`/notice/${n.id}`, 302)
  return c.body(NoticeDetail(n, { preview: true }).toString(), 200, {
    'Content-Type': 'text/html; charset=UTF-8', 'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'private, no-store',
  })
})
app.get('/notice/:id', async (c) => {
  const notices = await listPublic<Notice>(c.env, 'notices')
  const n = notices.find(x => x.id === c.req.param('id'))
  if (!n) return c.notFound()
  await trackView(c.env, 'notice', n.id, isBot(c.req.header('User-Agent')))
  return c.html(NoticeDetail(n).toString())
})

// ── 이벤트 ──
app.get('/events', async (c) => {
  const events = await listPublic<EventItem>(c.env, 'events')
  return c.html(EventIndex(events).toString())
})
app.get('/events/:id', async (c) => {
  const events = await listPublic<EventItem>(c.env, 'events')
  const e = events.find(x => x.id === c.req.param('id'))
  if (!e) return c.notFound()
  await trackView(c.env, 'event', e.id, isBot(c.req.header('User-Agent')))
  return c.html(EventDetail(e).toString())
})

// ── 업로드 이미지 서빙 (칼럼 본문 삽입 이미지) ──
app.get('/uploads/columns/:file', async (c) => {
  const obj = await r2GetBinary(c.env, `uploads/columns/${c.req.param('file')}`)
  if (!obj) return c.notFound()
  return new Response(obj.body as any, { headers: { 'Content-Type': obj.contentType, 'Cache-Control': 'public, max-age=31536000, immutable' } })
})

// ── 비포애프터 ──
app.get('/cases', async (c) => {
  const member = await getMember(c)
  // 분야 필터 = 관리자 '비포애프터 카테고리' 목록 순서·이름 (2026-12-04)
  const [cases, cats] = await Promise.all([listPublic<CaseItem>(c.env, 'cases'), getCaseCategories(c.env)])
  const page = Math.max(1, parseInt(c.req.query('page') || '1') || 1)
  return c.html(CasesPage(cases, !!member, { cat: c.req.query('cat'), doctor: c.req.query('doctor'), page }, cats).toString())
})
// 진료사례 개별 페이지 — 텍스트 공개 색인, After 사진은 로그인 회원만 (/api/case-image 게이트 그대로)
app.get('/cases/:id', async (c) => {
  const member = await getMember(c)
  const cases = await listPublic<CaseItem>(c.env, 'cases')
  const item = cases.find(x => x.id === c.req.param('id'))
  if (!item) return c.notFound()
  const siblings = cases.filter(x => x.id !== item.id && x.category === item.category).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 3)
  let relCols: { slug: string; title: string }[] = []
  try {
    const colCats = caseColumnCats(item.category)
    relCols = (await listPublic<Column>(c.env, 'columns')).filter(x => x.published && colCats.includes(x.category))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 3).map(x => ({ slug: x.slug, title: x.title }))
  } catch {}
  return c.html(CaseDetailPage(item, !!member, siblings, relCols, await getCaseCategories(c.env)).toString())
})
// 케이스 이미지 — After는 로그인 게이팅 (2차 보호)
app.get('/api/case-image/:id/:type', async (c) => {
  const { id, type } = c.req.param()
  const member = await getMember(c)
  if (type === 'after' && !member) return c.json({ error: 'login required' }, 403)
  const cases = await listPublic<CaseItem>(c.env, 'cases')
  const item = cases.find(x => x.id === id)
  if (!item) return c.notFound()
  const key = type === 'after' ? (item.panoAfter || item.intraAfter) : (item.panoBefore || item.intraBefore)
  if (!key) return c.notFound()
  if (type === 'before') await trackView(c.env, 'case', item.id, isBot(c.req.header('User-Agent')))
  const obj = await r2GetBinary(c.env, key)
  if (!obj) return c.notFound()
  return new Response(obj.body as any, { headers: { 'Content-Type': obj.contentType, 'Cache-Control': 'private, max-age=3600' } })
})

// ════════════════ 인증 ════════════════
app.get('/auth/login', (c) => {
  const next = c.req.query('next') || '/'
  return c.html(LoginPage(next, c.req.query('err') || undefined, socialButtons(enabledProviders(c.env), next)).toString())
})
app.get('/auth/register', (c) => {
  const next = c.req.query('next') || '/'
  return c.html(RegisterPage(next, undefined, socialButtons(enabledProviders(c.env), next)).toString())
})
// 간편 로그인 (구글·카카오·네이버) — 키가 등록된 제공자만 동작
app.get('/auth/oauth/:p', (c) => { const p = c.req.param('p') as Provider; return ['google', 'kakao', 'naver'].includes(p) ? oauthStart(c, p) : c.notFound() })
app.get('/auth/oauth/:p/callback', (c) => { const p = c.req.param('p') as Provider; return ['google', 'kakao', 'naver'].includes(p) ? oauthCallback(c, p) : c.notFound() })
app.get('/auth/mypage', async (c) => {
  const m = await getMember(c)
  return m ? c.html(MyPage(m).toString()) : c.redirect('/auth/login?next=/auth/mypage')
})
app.post('/auth/register', async (c) => {
  const form = await c.req.parseBody()
  const name = String(form.name || '').trim()
  const email = String(form.email || '').trim().toLowerCase()
  const phone = String(form.phone || '').trim()
  const password = String(form.password || '')
  const next = String(form.next || '/')
  if (!form.agree_terms) return c.html(RegisterPage(next, '이용약관에 동의해 주세요.', socialButtons(enabledProviders(c.env), next), { name, email, phone }).toString())
  if (!form.agree_privacy) return c.html(RegisterPage(next, '개인정보 수집·이용에 동의해 주세요.', socialButtons(enabledProviders(c.env), next), { name, email, phone }).toString())
  if (!name || !email || !phone || password.length < 6) return c.html(RegisterPage(next, '입력 정보를 확인해 주세요.', socialButtons(enabledProviders(c.env), next), { name, email, phone }).toString())
  const users = await listCollection<any>(c.env, 'users')
  if (users.find(u => u.email === email)) return c.html(RegisterPage(next, '이미 가입된 이메일입니다.', socialButtons(enabledProviders(c.env), next), { name, email, phone }).toString())
  const pwHash = await hashPassword(password)
  await addToCollection(c.env, 'users', { id: uid('u_'), name, email, phone, pwHash, marketing: !!form.agree_marketing, provider: 'email', createdAt: Date.now() })
  await setMemberSession(c, { email, name })
  return c.redirect(next)
})
app.post('/auth/login', async (c) => {
  const form = await c.req.parseBody()
  const email = String(form.email || '').trim().toLowerCase()
  const password = String(form.password || '')
  const next = String(form.next || '/')
  const users = await listCollection<any>(c.env, 'users')
  const user = users.find(u => u.email === email)
  if (!user || !user.pwHash || !(await verifyPassword(password, user.pwHash))) {
    return c.html(LoginPage(next, '이메일 또는 비밀번호가 올바르지 않습니다.').toString())
  }
  await setMemberSession(c, { email: user.email, name: user.name })
  return c.redirect(next)
})
app.post('/auth/logout', (c) => { clearSession(c, 'session'); return c.redirect('/') })

// ════════════════ 예약 API ════════════════
app.post('/api/reservation', async (c) => {
  try {
    const data = await c.req.json<any>()
    // 허니팟(봇 차단): 숨김 필드 'website'가 채워져 있으면 봇 → 성공한 척하고 폐기
    if (data.website) return c.json({ ok: true })

    const name = String(data.name || '').trim()
    const phoneRaw = String(data.phone || '').trim()
    const treatment = String(data.treatment || '').trim()
    const phoneDigits = phoneRaw.replace(/[^0-9]/g, '')

    // ── 서버 측 검증 ──
    if (!name || !phoneRaw || !treatment) return c.json({ ok: false, error: '필수 항목을 입력해 주세요.' })
    if (name.length < 2 || name.length > 30) return c.json({ ok: false, error: '이름을 정확히 입력해 주세요.' })
    if (phoneDigits.length < 9 || phoneDigits.length > 11) return c.json({ ok: false, error: '연락처를 정확히 입력해 주세요. (예: 010-0000-0000)' })
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email))) return c.json({ ok: false, error: '이메일 형식이 올바르지 않습니다.' })
    if (String(data.message || '').length > 1000) return c.json({ ok: false, error: '문의 내용이 너무 깁니다.' })
    // 휴진일 선택 차단 (관리자 '진료일정'에서 휴진으로 지정한 날)
    const wantDate = String(data.date || '').trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(wantDate)) {
      const closed = closedDates(await getSchedule(c.env).catch(() => ({ days: {}, popupMonths: [], notes: {} } as any)))
      if (closed.includes(wantDate)) return c.json({ ok: false, error: `${Number(wantDate.slice(5, 7))}월 ${Number(wantDate.slice(8))}일은 휴진일입니다. 다른 날짜를 골라 주세요.` })
    }

    // 중복 제출 제한: 같은 연락처로 3분 이내 재접수 차단
    const recent = await listCollection<any>(c.env, 'reservations')
    const dup = recent.find(x => String(x.phone || '').replace(/[^0-9]/g, '') === phoneDigits && (Date.now() - (x.createdAt || 0)) < 3 * 60 * 1000)
    if (dup) return c.json({ ok: false, error: '방금 접수된 문의가 있습니다. 잠시 후 다시 시도해 주세요.' })

    const item = {
      id: uid('r_'),
      name,
      phone: phoneRaw,
      email: String(data.email || '').trim(),
      treatment,
      date: String(data.date || '').trim(),
      timeslot: String(data.timeslot || '').trim(),
      message: String(data.message || '').trim(),
      // 유입 경로(첫 방문 기준, 브라우저가 판정) — 경로별 예약 통계용
      source: String(data.source || '').trim().slice(0, 60) || undefined,
      landing: String(data.landing || '').trim().slice(0, 80) || undefined,
      status: '신규',
      createdAt: Date.now(),
    }
    await addToCollection(c.env, 'reservations', item)
    c.executionCtx?.waitUntil(notifyNewReservation(c.env, item))
    return c.json({ ok: true })
  } catch { return c.json({ ok: false, error: '접수에 실패했습니다.' }) }
})

// 예약 미처리 재알림 — 외부 크론(Worker allcare-cron, 30분 간격)이 호출. ?key=CRON_KEY 필수
app.get('/api/cron/reservation-remind', async (c) => {
  if (!c.env.CRON_KEY || c.req.query('key') !== c.env.CRON_KEY) return c.notFound()
  return c.json(await remindPendingReservations(c.env))
})

// 약관/개인정보
app.get('/privacy', (c) => c.html(legalPage('개인정보 처리방침', PRIVACY, '/privacy').toString()))
app.get('/terms', (c) => c.html(legalPage('이용약관', TERMS, '/terms').toString()))

// ── 실예약 로컬 통계 (중앙 대시보드 수집용 — 건수만, 개인정보 없음) ──
// ?key=<사이트 토큰|마스터 키> 필수. 불일치 시 404.
app.get('/api/local-stats', async (c) => {
  if (!isValidStatsKey(c.req.query('key'))) return c.notFound()
  const now = Date.now()
  const P = 28 * 86400_000
  let items: any[] = []
  try { items = await listCollection<any>(c.env, 'reservations') } catch {}
  const cur = items.filter((x) => Number(x?.createdAt || 0) >= now - P).length
  const prev = items.filter((x) => {
    const t = Number(x?.createdAt || 0)
    return t >= now - 2 * P && t < now - P
  }).length
  return c.json({ supported: true, tables: [{ name: 'reservations', cur, prev }], total: { cur, prev } })
})

// ════════════════ 404 ════════════════
app.notFound((c) => {
  const links = [
    { url: '/treatments', label: '진료 안내', icon: 'tooth' },
    { url: '/cases', label: '진료사례', icon: 'images' },
    { url: '/reservation', label: '예약 문의', icon: 'calendar-check' },
    { url: '/directions', label: '오시는 길', icon: 'location-dot' },
  ]
  const body = html`
  <section class="err-page">
    <div class="err-inner">
      <div class="err-tooth" aria-hidden="true"><i class="fa-solid fa-tooth"></i></div>
      <div class="err-code">404</div>
      <h1 class="err-title">길을 잃으셨나요?</h1>
      <p class="err-desc">찾으시는 페이지가 이동되었거나 존재하지 않습니다.<br>아래에서 필요한 곳으로 바로 이동하실 수 있습니다.</p>
      <div class="err-actions">
        <a href="/" class="btn btn-primary"><i class="fa-solid fa-house"></i> 홈으로</a>
        <a href="tel:${CLINIC.phoneRaw}" class="btn btn-outline"><i class="fa-solid fa-phone"></i> ${CLINIC.phone}</a>
      </div>
      <div class="err-links">
        ${raw(links.map(l => `<a href="${l.url}"><i class="fa-solid fa-${l.icon}"></i> ${l.label}</a>`).join(''))}
      </div>
    </div>
  </section>`
  return c.html(Page({ title: '페이지를 찾을 수 없습니다 (404) | 365올케어치과', description: '요청하신 페이지를 찾을 수 없습니다. 365올케어치과 주요 메뉴로 이동하세요.', path: '/404' }, body).toString(), 404)
})

function legalPage(title: string, content: string, path: string) {
  const body = html`
  <section class="page-hero"><div class="container"><h1>${title}</h1></div></section>
  <section class="section"><div class="container" style="max-width:820px"><div class="prose" style="white-space:pre-line">${content}</div></div></section>`
  return Page({ title: `${title} | 365올케어치과`, description: title, path }, body)
}

const PRIVACY = `365올케어치과(이하 "병원")는 「개인정보 보호법」 등 관련 법령을 준수하며, 이용자의 개인정보를 소중히 보호합니다.

1. 수집하는 개인정보 항목
- 회원가입: 이름, 이메일, 전화번호
- 간편 로그인(구글·카카오·네이버): 해당 서비스의 회원 식별값, 이름(별명), 이메일(제공에 동의한 경우)
- 예약 문의: 이름, 연락처, 이메일(선택)
- 예약 문의 내용에 이용자가 자발적으로 증상·불편사항 등 건강 관련 정보를 기재하는 경우, 해당 정보(민감정보)는 별도의 동의를 받아 수집·이용합니다.

2. 개인정보의 수집·이용 목적
- 회원 관리, 진료사례 열람 권한 부여, 예약 상담 및 진료 안내

3. 민감정보(건강정보)의 처리
- 병원은 예약 상담 목적에 한하여 이용자가 직접 입력한 건강 관련 정보를 처리하며, 목적 달성 후에는 지체 없이 파기합니다.
- 민감정보 수집·이용에는 정보주체의 별도 동의를 받으며, 동의를 거부하실 수 있습니다(단, 상담 진행에 제한이 있을 수 있습니다).

4. 개인정보의 보유 및 이용기간
- 회원정보: 회원 탈퇴 시까지
- 예약 문의: 상담 완료 후 1년(관련 법령에 별도 보존 의무가 있는 경우 해당 기간)
- 보유기간이 경과하거나 처리 목적이 달성된 개인정보는 지체 없이 파기합니다. 전자적 파일은 복구할 수 없는 방법으로 삭제하고, 종이 문서는 분쇄 또는 소각합니다.

5. 개인정보의 제3자 제공
- 병원은 이용자의 개인정보를 원칙적으로 외부에 제공하지 않으며, 법령에 근거하거나 이용자의 동의가 있는 경우에 한해 제공합니다.

6. 개인정보 처리의 위탁
- 병원은 원활한 서비스 제공을 위해 아래와 같이 개인정보 처리 업무를 위탁하고 있습니다.
  · 웹사이트 호스팅·인프라: Cloudflare, Inc.
  · 예약 알림 메일 발송: Resend (Plus Five Five, Inc.)
  · 예약 알림 메신저 발송(병원이 사용하는 경우): Telegram Messenger Inc.
- 위탁계약 시 개인정보가 안전하게 관리되도록 관련 사항을 규정하고 관리·감독합니다.

7. 이용자 및 법정대리인의 권리
- 이용자는 언제든지 본인의 개인정보 열람·정정·삭제·처리정지를 요청할 수 있으며, 병원은 지체 없이 조치합니다.

8. 개인정보 보호책임자
- 개인정보 보호책임자: 365올케어치과 관리책임자
- 연락처: ${CLINIC.phone} / ${CLINIC.email}
- 개인정보 관련 문의·불만·피해구제는 위 연락처로 접수하실 수 있습니다.

본 방침은 관련 법령 및 병원 내부 방침에 따라 변경될 수 있으며, 변경 시 웹사이트를 통해 공지합니다.

문의: ${CLINIC.phone}`

const TERMS = `제1조(목적)
본 약관은 365올케어치과 웹사이트가 제공하는 서비스의 이용 조건 및 절차에 관한 사항을 규정합니다.

제2조(서비스의 내용)
병원은 진료 안내, 예약 문의, 진료사례 및 칼럼 제공 등의 서비스를 제공합니다.

제3조(회원의 의무)
회원은 정확한 정보를 제공해야 하며, 타인의 정보를 도용해서는 안 됩니다.

제4조(면책)
본 사이트의 의료 정보는 일반적인 정보 제공을 목적으로 하며, 개별 진단·치료를 대신하지 않습니다.

문의: ${CLINIC.phone}`

export default app
