import { html, raw } from 'hono/html'
import { Page, PageHero } from '../components/page'
import { breadcrumbSchema } from '../components/layout'
import { CLINIC, TREATMENTS, DOCTORS, getDoctor, columnCategoriesForTreatment } from '../data/clinic'
import { pagerHtml, collectionGraph } from './column'
import { caseAutoSummary, clipSentences, flatText, validTs, isoOf, kstYmd } from '../lib/column-seo'
import { caseCategoryName, defaultCaseCategories, type CaseCategory } from '../lib/case-categories'

const BASE = `https://${CLINIC.domain}`
export const CASE_PER = 12

export type CaseItem = {
  id: string
  title: string
  description: string
  ageGroup: string       // 환자 나이대
  gender: string         // 성별
  category: string       // 진료 카테고리 (treatment slug)
  region: string         // 지역 카테고리
  doctor: string         // 담당 원장 slug
  period: string         // 치료 기간
  // 이미지 키 (R2). 업로드 안 된 것은 표시 안 함
  panoBefore?: string
  panoAfter?: string
  intraBefore?: string
  intraAfter?: string
  createdAt: number
  updatedAt?: number
}

// ============================================================
// 비포애프터 목록 /cases  (?cat= / ?doctor= 필터)
//   cats: 관리자가 편집한 비포애프터 카테고리(lib/case-categories.ts) — 필터 순서·이름이 이 목록을 따른다
// ============================================================
export function CasesPage(cases: CaseItem[], loggedIn: boolean, filter: { cat?: string; doctor?: string; page?: number }, cats: CaseCategory[] = defaultCaseCategories()) {
  // 분야(?cat=)·의료진(?doctor=) 필터와 ?page=N 은 서버에서 적용 → 검색엔진이 따라갈 수 있는 a 링크 목록
  //   관리 목록의 slug + 진료 페이지 slug(진료 페이지의 '비포/애프터' 링크 주소 보호)를 받는다
  const cat = filter.cat && (cats.some(t => t.slug === filter.cat) || TREATMENTS.some(t => t.slug === filter.cat)) ? filter.cat : ''
  let filtered = [...cases].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
  if (filter.doctor) filtered = filtered.filter(c => c.doctor === filter.doctor)
  if (cat) filtered = filtered.filter(c => c.category === cat)
  const total = filtered.length
  const pages = Math.max(1, Math.ceil(total / CASE_PER))
  const page = Math.min(Math.max(1, filter.page || 1), pages)
  const offset = (page - 1) * CASE_PER
  filtered = filtered.slice(offset, offset + CASE_PER)

  const catName = (slug: string) => caseCategoryName(slug, cats)
  const escH = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const docName = (slug: string) => DOCTORS.find(d => d.slug === slug)?.name || ''
  // 필터: 관리 목록 순서대로, 사례가 있는 카테고리만 (+ 지금 고른 카테고리)
  const usedCats = cats.filter(t => t.slug === cat || cases.some(c => c.category === t.slug))
  if (cat && !usedCats.some(t => t.slug === cat)) usedCats.push({ slug: cat, name: catName(cat) })
  const qs = [cat ? `cat=${cat}` : '', filter.doctor ? `doctor=${filter.doctor}` : '', page > 1 ? `page=${page}` : ''].filter(Boolean).join('&')
  const path = `/cases${qs ? `?${qs}` : ''}`
  const pageSuffix = page > 1 ? ` (${page}페이지)` : ''

  const body = html`
  ${PageHero({
    crumb: [{ name: '홈', url: '/' }, { name: '진료사례', url: '/cases' }, ...(cat ? [{ name: catName(cat), url: `/cases?cat=${cat}` }] : [])],
    chapter: 'Stories of Recovery',
    title: '먼저 다녀간 이야기',
    desc: '한 사람의 불편이 회복으로 바뀌는 과정의 기록입니다. 치료 결과는 개인의 상태에 따라 차이가 있을 수 있습니다.',
  })}

  <section class="section">
    <div class="container">
      <!-- 분야 필터 (서버 렌더 링크 ?cat=) — 사례가 있는 분야만 -->
      <nav class="reveal case-filter" id="caseFilter" aria-label="분야별 진료사례" style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px;align-items:center">
        <a href="/cases" class="tag-pill${!cat ? ' active' : ''}">전체</a>
        ${raw(usedCats.map(t => `
          <a href="/cases?cat=${t.slug}" class="tag-pill${cat === t.slug ? ' active' : ''}">${escH(t.name)}</a>`).join(''))}
        <span id="caseCount" style="margin-left:auto;font-size:13px;color:var(--gray-600)">총 ${total}건</span>
      </nav>
      ${cat && TREATMENTS.some(t => t.slug === cat) ? raw(`<p class="reveal" style="margin:0 0 22px;font-size:14px;color:var(--gray-600)"><a href="/treatments/${cat}" style="font-weight:700;color:var(--brand-accent)">${catName(cat)} 진료 안내</a> · <a href="/column?cat=${cat}" style="font-weight:700;color:var(--brand-accent)">${catName(cat)} 칼럼</a></p>`) : ''}

      ${!loggedIn ? html`
        <div class="reveal" style="background:var(--beige-soft);border-radius:var(--radius);padding:20px 24px;margin-bottom:30px;display:flex;align-items:center;gap:14px;flex-wrap:wrap">
          <i class="fa-solid fa-lock text-mint" style="font-size:20px"></i>
          <span style="flex:1;min-width:200px">치료 후(After) 사진은 의료법에 따라 <strong>로그인한 회원</strong>에게만 공개됩니다.</span>
          <a href="/auth/login?next=/cases" class="btn btn-primary" style="padding:10px 20px;font-size:14px">로그인 / 회원가입</a>
        </div>
      ` : ''}

      ${filtered.length === 0 ? html`
        <div class="reveal" style="text-align:center;padding:80px 0;color:var(--gray-600)">
          <i class="fa-solid fa-images" style="font-size:48px;color:var(--gray-200);margin-bottom:16px"></i>
          <p>등록된 진료사례가 준비 중입니다.</p>
        </div>
      ` : html`
        <div class="case-grid" id="caseGrid">
          ${raw(filtered.map((c, i) => caseCard(c, loggedIn, catName, docName, offset + i)).join(''))}
        </div>
        ${raw(pagerHtml(`/cases?${cat ? `cat=${cat}&` : ''}${filter.doctor ? `doctor=${filter.doctor}&` : ''}`, page, pages))}
        <div id="caseEmpty" hidden style="text-align:center;padding:60px 0;color:var(--gray-600)">
          <i class="fa-solid fa-filter-circle-xmark" style="font-size:40px;color:var(--gray-200);margin-bottom:14px"></i>
          <p>선택하신 진료 분야의 사례가 아직 없습니다.</p>
        </div>
      `}
    </div>
  </section>

  <!-- 라이트박스 -->
  <div class="case-lightbox" id="caseLightbox" hidden>
    <div class="cl-backdrop" data-cl-close></div>
    <div class="cl-card" role="dialog" aria-modal="true" aria-label="진료사례 상세">
      <button type="button" class="cl-close" data-cl-close aria-label="닫기"><i class="fa-solid fa-xmark"></i></button>
      <div class="cl-media">
        <figure><img id="clBefore" alt="치료 전"><figcaption>Before</figcaption></figure>
        <figure id="clAfterFig"><img id="clAfter" alt="치료 후"><figcaption>After</figcaption></figure>
      </div>
      <div class="cl-info">
        <span class="cl-cat" id="clCat"></span>
        <h2 id="clTitle"></h2>
        <div id="clDesc" class="prose case-body cl-body"></div>
        <ul class="cl-tags" id="clTags"></ul>
        <a id="clDoctor" class="cl-doctor" href="#" hidden></a>
        <div class="cl-cta">
          <a href="/reservation" class="btn btn-accent" style="font-size:14px"><i class="fa-solid fa-calendar-check"></i> 비슷한 고민, 상담받기</a>
          <!-- §S20⑤: 사례 → 같은 분야 칼럼 역링크 (JS가 카테고리 주입) -->
          <a id="clColumn" href="/column" class="btn btn-outline" style="font-size:14px" hidden><i class="fa-solid fa-pen-nib"></i> 관련 칼럼 읽기</a>
          <a id="clFull" href="/cases" class="cl-full">사례 전체 보기 <i class="fa-solid fa-arrow-right" style="font-size:11px"></i></a>
        </div>
      </div>
    </div>
  </div>
  ${ctaBand()}
  `
  return Page({
    title: (cat ? `${catName(cat)} 비포애프터${pageSuffix} | 진료사례 | 365올케어치과` : `비포/애프터 진료사례${pageSuffix} | 365올케어치과`),
    description: (cat
      ? `약수역 365올케어치과 ${catName(cat)} 실제 진료사례 ${total}건. 진단·치료 과정과 치료 기간을 공개하며, 치료 후 사진은 로그인 회원에게만 보여드립니다. 결과는 개인에 따라 차이가 있을 수 있습니다.`
      : '약수역 365올케어치과의 실제 임플란트·치아교정·심미보철 치료 전후(Before/After) 진료사례 모음. 동의를 받은 케이스만 공개하며, 파노라마·구강 사진으로 치료 과정을 투명하게 안내합니다. 치료 결과는 개인의 구강 상태에 따라 차이가 있을 수 있습니다.') + pageSuffix,
    path,
    schema: [collectionGraph({
      path, name: `${cat ? `${catName(cat)} ` : ''}진료사례 목록${pageSuffix}`, total, offset,
      items: filtered.map(c => ({ name: storyLine(c, catName), path: `/cases/${c.id}` })),
      crumbs: [{ name: '홈', url: '/' }, { name: '진료사례', url: '/cases' }, ...(cat ? [{ name: catName(cat), url: `/cases?cat=${cat}` }] : [])],
    })],
  }, body)
}

function caseCard(c: CaseItem, loggedIn: boolean, catName: (s: string) => string, docName: (s: string) => string, i: number) {
  // 비포/애프터 슬라이더 — 애프터는 로그인 게이팅 (1차: SSR에서 src 차단)
  const hasPanos = c.panoBefore || c.panoAfter
  const before = c.panoBefore || c.intraBefore
  const after = c.panoAfter || c.intraAfter
  const afterSrc = loggedIn && after ? `/api/case-image/${c.id}/after` : ''
  const beforeSrc = before ? `/api/case-image/${c.id}/before` : ''
  const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const tagsHtml = [
    c.ageGroup ? `${c.ageGroup} ${c.gender || ''}` : '',
    c.period ? `치료기간 ${c.period}` : '',
    c.region ? c.region : '',
  ].filter(Boolean).map(t => `<li>${esc(t)}</li>`).join('')

  return `
  <article class="case-card reveal reveal-d${(i % 3) + 1}" data-cat="${esc(c.category)}"
    data-before="${esc(beforeSrc)}" data-after="${esc(afterSrc)}" data-locked="${loggedIn ? '0' : '1'}"
    data-title="${esc(storyLine(c, catName))}" data-cat-name="${esc(catName(c.category))}"
    data-id="${esc(c.id)}" data-tags="${esc(tagsHtml)}"
    data-doctor="${esc(c.doctor || '')}" data-doctor-name="${esc(docName(c.doctor) ? docName(c.doctor) + ' 원장' : '')}">
    
    <div class="ba-slider${loggedIn ? '' : ' locked'}">
      ${beforeSrc ? `<img src="${beforeSrc}" alt="${esc(catName(c.category))} 치료 전" loading="lazy" decoding="async">` : `<div style="position:absolute;inset:0;display:grid;place-items:center;color:var(--gray-400);background:var(--gray-100)"><i class="fa-solid fa-image" style="font-size:32px"></i></div>`}
      <span class="ba-label before">Before</span>
      ${loggedIn && afterSrc ? `
        <div class="ba-after-wrap"><img src="${afterSrc}" alt="${esc(catName(c.category))} 치료 후" loading="lazy" decoding="async"></div>
        <span class="ba-label after">After</span>
        <div class="ba-handle"></div>
      ` : `
        <div class="gate">
          <div>
            <i class="fa-solid fa-lock"></i>
            <p style="font-weight:700;margin-bottom:4px">After 사진</p>
            <p style="font-size:13px;opacity:.85;margin-bottom:14px">로그인 후 확인하실 수 있습니다</p>
            <a href="/auth/login?next=/cases/${esc(c.id)}" rel="nofollow" class="btn btn-accent" style="padding:8px 18px;font-size:13px">로그인</a>
          </div>
        </div>
      `}
    </div>
    <div class="case-meta">
      <h2 class="case-story-line"><a href="/cases/${esc(c.id)}">${esc(storyLine(c, catName))}</a></h2>
      <button type="button" class="case-detail-btn" aria-label="${esc(storyLine(c, catName))} 크게 보기"><i class="fa-solid fa-up-right-and-down-left-from-center"></i> 크게 보기</button>
      <template class="case-body-tpl">${caseBodyHtml(c.description)}</template>
    </div>
  </article>`
}

// 사례 본문 → 소제목·단락·목록 HTML (2026-11-09 원장 요청: '크게 보기' 창도 상세 페이지처럼 나눠 보이게)
//  - 빈 줄로 나뉜 덩어리 단위. 덩어리 첫 줄이 짧고 마침표가 없으면(예: '에어플로우란', '치료 전 상태') 소제목
//  - 마침표 없이 끝나는 문장 줄이 2개 이상 이어지면(예: '알아두실 점' 항목) 목록. '-·•' 로 시작하는 줄도 목록
//  - 맨 끝 '키워드, 키워드, …' 줄은 작은 글씨
export function caseBodyHtml(text: string): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const blocks = String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n+/).map(b => b.split('\n').map(l => l.trim()).filter(Boolean)).filter(b => b.length)
  const isBullet = (l: string) => /^[-·•▪◦*]\s*/.test(l) || /^\d+[.)]\s+/.test(l)
  const ends = (l: string) => /[.!?。…:)\]」』"'”’]$/.test(l)
  const isHead = (l: string) => l.length <= 26 && !ends(l) && !/니다$/.test(l) && !/^[※*]/.test(l) && !isBullet(l) && !/,/.test(l)
  type U = { t: 'h' | 'p' | 'li' | 'kw' | 'note'; lines: string[]; bullet?: boolean }
  const units: U[] = []
  blocks.forEach((b, bi) => {
    let lines = b
    if (lines.length > 1 && isHead(lines[0])) { units.push({ t: 'h', lines: [lines[0]] }); lines = lines.slice(1) }
    else if (lines.length === 1 && isHead(lines[0]) && bi < blocks.length - 1) { units.push({ t: 'h', lines }); return }
    // 마침표 없는 줄이 2줄 이상 한 덩어리 → 항목 목록 (예: '알아두실 점' 아래 3줄, '한눈에 보기' 아래 줄들)
    if (lines.length >= 2 && !lines.some(isBullet) && lines.every(l => !ends(l) && l.length > 6)) { lines.forEach(l => units.push({ t: 'li', bullet: true, lines: [l] })); return }
    if (lines.every(isBullet)) { lines.forEach(l => units.push({ t: 'li', bullet: true, lines: [l.replace(/^([-·•▪◦*]|\d+[.)])\s*/, '')] })); return }
    const one = lines.length === 1 ? lines[0] : ''
    if (one && (one.match(/,/g) || []).length >= 3 && !ends(one)) { units.push({ t: 'kw', lines }); return }
    if (/^※/.test(lines[0])) { units.push({ t: 'note', lines }); return }
    units.push({ t: one && !ends(one) && one.length > 12 ? 'li' : 'p', lines })
  })
  // 낱개로 떨어진 'li' 후보(마침표 없는 문장 1줄)는 2개 이상 이어질 때만 목록, 아니면 단락
  for (let i = 0; i < units.length; i++) {
    if (units[i].t !== 'li') continue
    let j = i; while (j < units.length && units[j].t === 'li') j++
    if (j - i < 2 && !units[i].bullet) units[i].t = 'p'
    i = j - 1
  }
  let out = '', inList = false
  for (const u of units) {
    if (u.t !== 'li' && inList) { out += '</ul>'; inList = false }
    const body = u.lines.map(esc).join('<br>')
    if (u.t === 'h') out += `<h3>${body}</h3>`
    else if (u.t === 'li') { if (!inList) { out += '<ul>'; inList = true } out += `<li>${body}</li>` }
    else if (u.t === 'kw') out += `<p class="case-kw">${body}</p>`
    else if (u.t === 'note') out += `<p class="case-note">${body}</p>`
    else out += `<p>${body}</p>`
  }
  if (inList) out += '</ul>'
  return out
}

// 사례 제목: 원장이 입력한 제목(치료 내용)을 우선 사용, 없으면 "진료명 치료 사례" (원장 요청 2026-09-16 — 지역·연령·성별·기간은 별도 태그로만 표시)
function storyLine(c: CaseItem, catName?: (slug: string) => string): string {
  const t = (c.title || '').trim()
  const generic = /환자분의|이야기$/.test(t)
  if (t && !generic) return t
  const cat = catName ? catName(c.category) : c.category
  return `${cat} 치료 사례`
}

// ============================================================
// 진료사례 상세 /cases/:id — 개별 URL (텍스트 공개 · After 사진은 로그인 회원만, 의료법 게이트 유지)
// ============================================================
export function CaseDetailPage(c: CaseItem, loggedIn: boolean, siblings: CaseItem[], relCols: { slug: string; title: string }[], cats: CaseCategory[] = defaultCaseCategories()) {
  const t = TREATMENTS.find(x => x.slug === c.category)   // 진료 페이지 연결(있을 때만)
  const catName = (s: string) => caseCategoryName(s, cats)
  const catLabel = c.category ? catName(c.category) : ''  // 표기명: 관리 목록(비포애프터 카테고리) 기준
  const txName = catLabel || '치과'
  const doc = c.doctor ? getDoctor(c.doctor) : undefined
  const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const title = storyLine(c, catName)
  const before = c.panoBefore || c.intraBefore
  const after = c.panoAfter || c.intraAfter
  const beforeSrc = before ? `/api/case-image/${c.id}/before` : ''
  const afterSrc = loggedIn && after ? `/api/case-image/${c.id}/after` : ''
  const summary = caseAutoSummary(c, txName, doc ? `${doc.name} ${doc.role}` : '', CLINIC.name)
  const created = validTs(c.createdAt)
  const modified = validTs(c.updatedAt, c.createdAt)
  const pageUrl = `${BASE}/cases/${c.id}`
  const pageTitle = `${catLabel ? `${catLabel} 사례 — ` : ''}${title}${c.period ? ` (${c.period})` : ''}`
  const desc = clipSentences(`${title}. ${flatText(c.description) || summary}`, 155, 60)
  const crumbs = [{ name: '홈', url: '/' }, { name: '진료사례', url: '/cases' }, ...(catLabel ? [{ name: catLabel, url: `/cases?cat=${c.category}` }] : []), { name: title, url: `/cases/${c.id}` }]
  const bc: any = breadcrumbSchema(crumbs, `${pageUrl}#breadcrumb`); delete bc['@context']
  const physicianId = doc ? `${BASE}/doctors/${doc.slug}#physician` : undefined
  // Review·AggregateRating 없음(의료법). 공개 사진 = 치료 전 사진만 → 이미지도 전 사진만
  const graph = [
    {
      '@type': 'MedicalWebPage',
      '@id': `${pageUrl}#webpage`,
      url: pageUrl,
      name: pageTitle,
      description: desc,
      inLanguage: 'ko-KR',
      isPartOf: { '@id': `${BASE}/#website` },
      breadcrumb: { '@id': `${pageUrl}#breadcrumb` },
      about: t ? { '@id': `${BASE}/treatments/${t.slug}#procedure` } : { '@id': `${BASE}/#clinic` },
      ...(physicianId ? { reviewedBy: { '@id': physicianId } } : {}),
      ...(modified ? { lastReviewed: kstYmd(modified), dateModified: isoOf(modified) } : {}),
      ...(created ? { datePublished: isoOf(created) } : {}),
      ...(beforeSrc ? { primaryImageOfPage: { '@type': 'ImageObject', url: `${BASE}${beforeSrc}`, caption: `${txName} 치료 전` } } : {}),
      medicalAudience: { '@type': 'MedicalAudience', audienceType: 'Patient' },
      speakable: { '@type': 'SpeakableSpecification', cssSelector: ['h1', '.answer-summary'] },
    },
    bc,
  ]
  const facts: [string, string][] = [
    ['진료', t ? `<a href="/treatments/${t.slug}">${esc(catLabel)}</a>` : esc(catLabel)],
    ['치료 기간', esc(c.period || '')],
    ['담당', doc ? `<a href="/doctors/${doc.slug}">${esc(doc.name)} ${esc(doc.role)}</a>` : ''],
  ]
  const body = html`
  ${PageHero({ crumb: crumbs, chapter: 'Case Story', title })}
  <section class="section">
    <div class="container" style="max-width:880px">
      <div class="answer-summary-box reveal">
        <p class="answer-summary-label"><i class="fa-solid fa-clipboard-list"></i> 사례 요약</p>
        <p class="answer-summary">${summary}</p>
        <dl class="case-facts">${raw(facts.filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join(''))}</dl>
      </div>

      <div class="case-detail-media reveal">
        ${beforeSrc ? raw(`<figure><img src="${beforeSrc}" alt="${esc(txName)} 치료 전" decoding="async"><figcaption>Before</figcaption></figure>`) : ''}
        ${after ? (afterSrc
          ? raw(`<figure><img src="${afterSrc}" alt="${esc(txName)} 치료 후" loading="lazy" decoding="async"><figcaption>After</figcaption></figure>`)
          : raw(`<figure class="case-after-locked"><div><i class="fa-solid fa-lock"></i><p><strong>After 사진</strong></p><p>의료법에 따라 로그인한 회원에게만 공개됩니다.</p><a href="/auth/login?next=/cases/${esc(c.id)}" rel="nofollow" class="btn btn-accent" style="padding:8px 18px;font-size:13px">로그인 / 회원가입</a></div><figcaption>After</figcaption></figure>`)) : ''}
      </div>

      ${c.description ? html`
      <h2 style="font-size:1.4rem;margin:40px 0 14px">진단과 치료 과정</h2>
      <div class="prose case-body reveal">${raw(caseBodyHtml(c.description))}</div>` : ''}
      <p style="font-size:12.5px;color:var(--gray-400);margin-top:24px">※ 환자 동의를 받아 게시한 사례이며, 전후 사진은 같은 촬영 조건에서 기록했습니다. 치료 결과는 개인의 구강 상태에 따라 차이가 있을 수 있습니다.</p>

      <div class="col-cta-row" style="margin-top:28px">
        ${t ? raw(`<a href="/treatments/${t.slug}" class="btn btn-primary"><i class="fa-solid fa-tooth"></i> ${esc(t.name)} 진료 소개</a>`) : ''}
        <a href="/reservation" class="btn btn-accent"><i class="fa-solid fa-calendar-check"></i> 비슷한 고민, 상담받기</a>
        <a href="/cases" class="btn btn-outline"><i class="fa-solid fa-list"></i> 사례 목록</a>
      </div>

      ${siblings.length || relCols.length ? html`
      <div class="grid-2" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px;margin-top:50px">
        ${siblings.length ? html`<div class="inlink-box"><h3><i class="fa-solid fa-images text-mint"></i> ${txName} 다른 사례</h3>${raw(siblings.map(s => `<a href="/cases/${esc(s.id)}"><span>${esc(storyLine(s, catName))}</span><i class="fa-solid fa-arrow-right" style="font-size:12px"></i></a>`).join(''))}</div>` : ''}
        ${relCols.length ? html`<div class="inlink-box"><h3><i class="fa-solid fa-pen-nib text-mint"></i> ${txName} 관련 칼럼</h3>${raw(relCols.map(r => `<a href="/column/${esc(r.slug)}"><span>${esc(r.title)}</span><i class="fa-solid fa-arrow-right" style="font-size:12px"></i></a>`).join(''))}</div>` : ''}
      </div>` : ''}
    </div>
  </section>
  ${ctaBand()}`
  return Page({
    title: `${pageTitle} | 365올케어치과`,
    description: desc,
    path: `/cases/${c.id}`,
    ogType: 'article',
    article: { published: isoOf(created), modified: isoOf(modified), section: catLabel || undefined },
    ogImage: undefined, // 사례 사진은 OG 공유 미리보기에 쓰지 않음(사이트 기본 이미지)
    schema: [{ '@context': 'https://schema.org', '@graph': graph }],
  }, body)
}

/** 진료 slug 에 연결되는 칼럼 카테고리 (resin-inlay→conservative 등) */
export const caseColumnCats = (slug: string) => columnCategoriesForTreatment(slug)

function ctaBand() {
  return html`
  <section class="section" style="padding-top:0">
    <div class="container">
      <div class="cta-band reveal epilogue-band">
        <h2>다음 이야기는, 당신의 차례입니다</h2>
        <p>정확한 진단은 직접 상담을 통해 받아보실 수 있습니다.</p>
        <div class="actions">
          <a href="/reservation" class="btn btn-accent"><i class="fa-solid fa-calendar-check"></i> 예약 문의</a>
          <a href="tel:${CLINIC.phoneRaw}" class="btn btn-ghost"><i class="fa-solid fa-phone"></i> ${CLINIC.phone}</a>
        </div>
      </div>
    </div>
  </section>`
}
