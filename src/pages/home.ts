import { html, raw } from 'hono/html'
import { Page } from '../components/page'
import { organizationSchema, websiteSchema, faqSchema } from '../components/layout'
import { CLINIC, CORE_TREATMENTS, SUB_TREATMENTS, DOCTORS, TX_IMAGES } from '../data/clinic'
import { STORY_BRANCHES } from '../data/story'
import { speakableSchema } from '../lib/seo-engine'
import { truncate } from '../lib/text'
import { txIcon, iconHtml } from '../data/tx-icons'
import { docTag } from '../lib/doc-tags'
import { yaksuCardGrid, yaksuCardItemList, YAKSU_CARD_CSS } from '../lib/yaksu-cards'

// 핵심 진료별 영문 캐치프레이즈
const TX_ENG: Record<string, string> = {
  implant: 'Expert-Level Implant.',
  ortho: 'A Balanced Bite.',
  esthetic: 'Art, not alteration.',
}

// 섹션 헤드 — 직설적 진료 중심 (책 메타포 제거: 라벨 + 제목 + 리드)
function sectionHead(label: string, title: string, lead?: string, center = true) {
  return `
  <header class="sec-head reveal${center ? ' sec-head--center' : ''}">
    <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> ${label}</span>
    <h2 class="sec-title split-rise">${title}</h2>
    ${lead ? `<p class="sec-lead">${lead}</p>` : ''}
  </header>`
}

// kind 'event': 관리자에서 '상단 고정'한 진행중 이벤트 (2026-12-04) — 같은 카드 디자인, 머리표만 '이벤트'
type HomePopup = { id: string; title: string; body: string; image?: string; href?: string; poster?: boolean; kind?: 'event' }

const escAttr = (s: unknown) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;')

// 공지 팝업 카드 1장 — 카드별 고유 id·aria-labelledby
function noticePopCard(p: HomePopup): string {
  const id = escAttr(p.id)
  const href = p.href || `/notice/${encodeURIComponent(p.id)}`
  const text = p.body.length > 140 ? p.body.slice(0, 140) + '…' : p.body
  // 포스터형(세로 진료일정 달력): 이미지만 크게 — 제목은 화면 낭독기용으로만, 본문은 이미지에 이미 들어 있음
  if (p.poster && p.image) return `
    <div class="np-card np-poster" id="np-card-${id}" data-pop-id="${id}" role="group" aria-labelledby="np-title-${id}">
      <button type="button" class="np-x" data-np-act="close" aria-label="${escAttr(p.title)} 공지 닫기"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      <h3 class="sr-only" id="np-title-${id}">${escAttr(p.title)}</h3>
      <a href="${href}" class="np-img"><img src="${escAttr(p.image)}" alt="${escAttr(p.title)} — ${escAttr(text)}" width="1050" height="1485"></a>
      <div class="np-foot">
        <button type="button" class="np-dismiss" data-np-act="hide"><input type="checkbox" tabindex="-1" aria-hidden="true"> <span>오늘 하루 보지 않기</span></button>
        <button type="button" class="np-close-text" data-np-act="close">닫기</button>
      </div>
    </div>`
  return `
    <div class="np-card" id="np-card-${id}" data-pop-id="${id}" role="group" aria-labelledby="np-title-${id}">
      <button type="button" class="np-x" data-np-act="close" aria-label="${escAttr(p.title)} ${p.kind === 'event' ? '이벤트' : '공지'} 닫기"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
      ${p.image ? `<a href="${href}" class="np-img"><img src="${escAttr(p.image)}" alt="${escAttr(p.title)}" loading="lazy"></a>` : ''}
      <div class="np-body">
        <span class="np-label">${p.kind === 'event' ? '<i class="fa-solid fa-gift" aria-hidden="true"></i> 이벤트' : '<i class="fa-solid fa-bullhorn" aria-hidden="true"></i> 공지사항'}</span>
        <h3 class="np-title" id="np-title-${id}">${escAttr(p.title)}</h3>
        <p class="np-text">${escAttr(text)}</p>
        <a href="${href}" class="btn btn-primary np-more">자세히 보기 <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></a>
      </div>
      <div class="np-foot">
        <button type="button" class="np-dismiss" data-np-act="hide"><input type="checkbox" tabindex="-1" aria-hidden="true"> <span>오늘 하루 보지 않기</span></button>
        <button type="button" class="np-close-text" data-np-act="close">닫기</button>
      </div>
    </div>`
}

// 동작 스크립트 — 서버 값 삽입 없음(카드의 data-pop-id만 사용)
// 숨김 키는 기존 형식 유지: localStorage np_dismiss_{id} = 만료 시각(ms)
const NOTICE_POP_JS = `
(function(){
  var ov=document.getElementById('noticePop');
  if(!ov) return;
  var stack=ov.querySelector('.np-stack'),nav=ov.querySelector('.np-nav'),ind=ov.querySelector('.np-ind'),chip=ov.querySelector('.np-expand'),allbar=ov.querySelector('.np-allbar');
  function key(id){return 'np_dismiss_'+id;}
  function cards(){return Array.prototype.slice.call(stack.querySelectorAll('.np-card:not(.np-out)'));}
  // 오늘 숨긴 카드는 렌더 전에 제거
  Array.prototype.slice.call(stack.querySelectorAll('.np-card')).forEach(function(c){
    try{ var u=localStorage.getItem(key(c.getAttribute('data-pop-id'))); if(u && Date.now()<parseInt(u,10)) c.parentNode.removeChild(c); }catch(e){}
  });
  if(!cards().length){ ov.parentNode.removeChild(ov); return; }
  if(allbar) allbar.hidden=cards().length<2;
  var mq=matchMedia('(max-width: 767px)');
  var compact=mq.matches, idx=0, prevOverflow='', locked=false;
  function lock(){ if(!locked){ prevOverflow=document.body.style.overflow; document.body.style.overflow='hidden'; locked=true; } }
  function unlock(){ if(locked){ document.body.style.overflow=prevOverflow; locked=false; } }
  function setDialog(on){
    if(on){ ov.setAttribute('role','dialog'); ov.setAttribute('aria-modal','true'); }
    else{ ov.setAttribute('role','region'); ov.removeAttribute('aria-modal'); }
  }
  function updateChip(){
    var n=cards().length;
    chip.innerHTML=n>1?'진료 공지 <span class="np-count">'+n+'</span>':'진료 공지 보기';
    chip.setAttribute('aria-label','진료 공지 '+n+'건 보기');
    if(allbar) allbar.hidden=n<2;
  }
  function show(i,dir){
    var cs=cards(); if(!cs.length) return;
    idx=(i+cs.length)%cs.length;
    cs.forEach(function(c,k){ c.classList.toggle('np-active',k===idx); c.style.setProperty('--np-dx',dir?(dir*36)+'px':'0px'); });
    ind.textContent=(idx+1)+' / '+cs.length;
    nav.hidden=cs.length<2;
  }
  function focusFirst(){
    var c=ov.classList.contains('np-single')?stack.querySelector('.np-card.np-active'):cards()[0];
    var b=c&&c.querySelector('.np-x'); if(b){ try{ b.focus({preventScroll:true}); }catch(e){ b.focus(); } }
  }
  function applyMode(){
    if(compact){ ov.classList.add('np-compact'); ov.classList.remove('np-single'); setDialog(false); updateChip(); return; }
    ov.classList.remove('np-compact'); setDialog(true);
    ov.classList.toggle('np-single',mq.matches);
    if(mq.matches) show(idx,0);
  }
  function closeAll(){ ov.hidden=true; unlock(); }
  // 모바일 '진료 공지' 버튼은 첫 화면에서만 — 스크롤하면 숨겨 소개 문구·구역 제목을 가리지 않게 (2026-11-09 원장 요청 ①안)
  // 2026-11-10: 스크롤을 시작하자마자(12px) 접고, 맨 위로 돌아오면 다시 보인다
  var away=false;
  function onScroll(){ var a=(window.scrollY||window.pageYOffset)>12; if(a!==away){ away=a; ov.classList.toggle('np-chip-away',a); } }
  window.addEventListener('scroll',onScroll,{passive:true}); onScroll();
  function removeCard(c){
    c.classList.add('np-out');
    var single=ov.classList.contains('np-single');
    var left=cards().length;
    if(!left){ closeAll(); return; }
    if(single){ c.parentNode.removeChild(c); show(Math.min(idx,left-1),0); }
    else setTimeout(function(){ if(c.parentNode) c.parentNode.removeChild(c); },240);
    updateChip();
    setTimeout(focusFirst,single?0:250);
  }
  stack.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('[data-np-act]');
    if(!b){ if(e.target===stack && !ov.classList.contains('np-single')) closeAll(); return; }
    e.preventDefault();
    var c=b.closest('.np-card');
    if(b.getAttribute('data-np-act')==='hide'){
      var cb=b.querySelector('input'); if(cb) cb.checked=true;
      try{ localStorage.setItem(key(c.getAttribute('data-pop-id')),String(Date.now()+86400000)); }catch(err){}
    }
    removeCard(c);
  });
  // 팝업 모두 닫기 / 오늘 하루 모두 보지 않기 (2026-11-04 원장 요청: PC에서 하나씩 닫아야 하는 불편)
  if(allbar) allbar.addEventListener('click',function(e){
    var b=e.target.closest&&e.target.closest('[data-np-all]'); if(!b) return;
    if(b.getAttribute('data-np-all')==='hide'){
      cards().forEach(function(c){ try{ localStorage.setItem(key(c.getAttribute('data-pop-id')),String(Date.now()+86400000)); }catch(err){} });
    }
    closeAll();
  });
  chip.addEventListener('click',function(){
    compact=false; chip.setAttribute('aria-expanded','true');
    applyMode(); lock(); focusFirst();
  });
  ov.querySelector('.np-prev').addEventListener('click',function(){ show(idx-1,-1); focusFirst(); });
  ov.querySelector('.np-next').addEventListener('click',function(){ show(idx+1,1); focusFirst(); });
  // 모바일 스와이프로 넘겨보기
  var sx=0,sy=0,tracking=false;
  stack.addEventListener('touchstart',function(e){ if(!ov.classList.contains('np-single')||e.touches.length!==1) return; tracking=true; sx=e.touches[0].clientX; sy=e.touches[0].clientY; },{passive:true});
  stack.addEventListener('touchend',function(e){
    if(!tracking) return; tracking=false;
    var t=e.changedTouches[0], dx=t.clientX-sx, dy=t.clientY-sy;
    if(Math.abs(dx)>50&&Math.abs(dx)>Math.abs(dy)*1.3){ if(dx<0) show(idx+1,1); else show(idx-1,-1); }
  },{passive:true});
  ov.addEventListener('click',function(e){ if(e.target===ov && !compact) closeAll(); });
  document.addEventListener('keydown',function(e){
    if(ov.hidden) return;
    if(e.key==='Escape') closeAll();
    else if(ov.classList.contains('np-single')&&!compact){ if(e.key==='ArrowRight') show(idx+1,1); else if(e.key==='ArrowLeft') show(idx-1,-1); }
  });
  var onMq=function(){ if(!compact && !ov.hidden) applyMode(); };
  if(mq.addEventListener) mq.addEventListener('change',onMq); else if(mq.addListener) mq.addListener(onMq);
  applyMode();
  ov.hidden=false;
  if(!compact){ lock(); setTimeout(focusFirst,60); }
})();
`

// 공지 팝업 (관리자 설정) — 최대 5건. PC는 나란히, 모바일은 칩 → 한 장씩 넘겨보기
function noticePopHtml(popups: HomePopup[]): string {
  if (!popups.length) return ''
  return `
  <!-- ============ 공지 팝업 (관리자 설정, 최대 5건) ============ -->
  <div class="notice-pop" id="noticePop" role="dialog" aria-modal="true" aria-label="공지사항" hidden>
    <button type="button" class="np-expand" aria-expanded="false" aria-controls="npStack">진료 공지 보기</button>
    <div class="np-stack" id="npStack">${popups.map(noticePopCard).join('')}
    </div>
    <div class="np-nav" hidden>
      <button type="button" class="np-prev" aria-label="이전 공지">&lsaquo;</button>
      <span class="np-ind" aria-live="polite">1 / ${popups.length}</span>
      <button type="button" class="np-next" aria-label="다음 공지">&rsaquo;</button>
    </div>
    <div class="np-allbar"${popups.length < 2 ? ' hidden' : ''}>
      <button type="button" data-np-all="hide">오늘 하루 모두 보지 않기</button>
      <button type="button" data-np-all="close" class="np-allclose">팝업 모두 닫기 <i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
    </div>
  </div>
  <style>
    .notice-pop:not(.np-compact){flex-direction:column}
    .notice-pop:not(.np-compact) .np-stack{margin:auto 0 0;width:100%}
    .notice-pop.np-single .np-nav{margin-bottom:0}
    .notice-pop .np-allbar{position:relative;z-index:2;display:flex;justify-content:center;gap:10px;flex-wrap:wrap;margin:14px auto auto;width:100%}
    .notice-pop .np-allbar[hidden],.notice-pop.np-compact .np-allbar{display:none}
    .notice-pop .np-allbar button{min-height:44px;padding:10px 18px;border-radius:4px;border:1px solid var(--gold,#b08d57);background:var(--ivory,#fffeee);color:var(--navy-800,#062741);font:600 14px var(--font-sans,sans-serif);cursor:pointer;box-shadow:0 4px 14px #06274133}
    .notice-pop .np-allbar .np-allclose{background:var(--navy-800,#062741);color:#fffeee;border-color:var(--navy-800,#062741)}
    .np-card.np-poster{width:min(460px,calc((min(90vh,100vh - 150px) - 76px) * .7071));max-height:90vh;overflow:hidden}
    .np-poster .np-img{background:none}
    .np-poster .np-img img{width:100%;height:auto;max-height:none;aspect-ratio:1050/1485;object-fit:contain}
    .np-poster .np-foot{position:static}
    .notice-pop.np-compact{transition:opacity .25s ease,transform .25s ease,visibility .25s}
    .notice-pop.np-compact.np-chip-away{opacity:0;visibility:hidden;transform:translateY(-8px);pointer-events:none}
    /* 2026-11-10 모바일 '진료 공지' 알약: 히어로 전문과목 줄(top 97px~)을 가리지 않게 메뉴 버튼 아래 빈 띠(60~90px)로 올리고 높이를 줄임. 누르는 영역은 ::after 로 44px 유지 */
    .notice-pop.np-compact{inset:60px 16px auto auto}
    .np-compact .np-expand{position:relative;min-height:0;height:30px;padding:0 10px 0 12px;font-size:13px;line-height:28px;white-space:nowrap;box-shadow:0 2px 10px #06274118}
    .np-compact .np-expand::after{content:'';position:absolute;inset:0 -6px -14px -6px}
    .np-compact .np-count{min-width:18px;height:18px;margin-left:5px;padding:0 5px;font-size:11px;vertical-align:0}
    body:has(.m-drawer.open) .notice-pop.np-compact{opacity:0;visibility:hidden;pointer-events:none}
    @media(max-width:767px){
      .notice-pop.np-single{padding:max(14px,env(safe-area-inset-top)) 8px max(14px,env(safe-area-inset-bottom))}
      /* 2026-11-17 원장 11/16 재점검 ②: 카드 + 넘김 버튼(44) + '모두' 버튼(44) + 간격·여백·하단 안전영역이 화면 높이 안에 들어가게.
         카드 최대 높이에서 아래 버튼 몫(--np-rest)을 미리 빼고, 넘치는 본문은 카드 안에서 스크롤 */
      .notice-pop.np-single{--np-rest:calc(160px + env(safe-area-inset-top) + env(safe-area-inset-bottom))}
      .notice-pop.np-single:has(.np-allbar[hidden]){--np-rest:calc(108px + env(safe-area-inset-top) + env(safe-area-inset-bottom))}
      .np-single .np-nav{margin:8px auto 0}
      .notice-pop .np-allbar{margin:8px auto 0;gap:8px;flex-wrap:nowrap}
      .notice-pop .np-allbar button{flex:0 1 auto;min-width:0;padding:10px 12px;font-size:13px;white-space:nowrap}
      .np-single .np-card,.np-single .np-card.np-active{max-height:calc(100svh - var(--np-rest))}
      .np-single .np-card.np-poster{width:min(100%,calc((100svh - var(--np-rest) - 71px) * .7071));margin:0 auto}
      .np-poster .np-img img{max-height:none}
    }
    @media(max-width:340px){.notice-pop .np-allbar button{padding:10px 8px;font-size:12.5px}}
  </style>
  <script>${NOTICE_POP_JS}</script>`
}

export function HomePage(popups: HomePopup[] = []) {
  const popupHtml = noticePopHtml(popups.slice(0, 5))

  const body = html`
  ${raw(popupHtml)}
  <!-- ============ HERO — 전문의 수술 역량 (웜베이지+딥네이비) ============ -->
  <section class="hero hero--heritage" id="prologue">
    <div class="hh-panel" aria-hidden="true"></div>
    <svg class="hh-ring" viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <path class="hr-arc" pathLength="1" d="M 78.8 21.2 A 41 41 0 1 0 91 50" vector-effect="non-scaling-stroke"/>
      <circle class="hr-dot" cx="88" cy="14" r="2.2"/>
    </svg>
    <div class="hero-top hh-top">
      <span>ALLCARE DENTAL — SPECIALIST COLLABORATIVE CARE</span>
      <span class="hero-coord">37.5534°N · 127.0114°E</span>
      <span>EST. 2023 · 약수역</span>
    </div>
    <div class="hero-inner hh-grid">
      <div class="hh-copy">
        <span class="hh-eyebrow reveal reveal-now"><i class="hh-diamond" aria-hidden="true"></i> 구강악안면외과 <strong>＋</strong> 통합치의학과 <em>더블보드 전문의</em> · 보철과 전문의 · 교정과 전문의 · 치의학박사 · 의식하진정법(수면진료)</span>
        <h1 class="hh-title hh-title--ko">
          <span class="line-mask"><span class="hh-ko-line"><span class="hh-chunk">믿고 찾는</span> <span class="hh-chunk">약수역</span></span></span>
          <span class="line-mask"><span class="hh-italic disp hh-ko-line">365올케어치과</span></span>
        </h1>
        <p class="hh-lead reveal reveal-d2 reveal-now"><strong>고난도 임플란트는 전문성을 더하고,</strong><br><strong>일반진료는 기본과 원칙에 충실합니다.</strong></p>
        <p class="hh-lead hh-lead--sub reveal reveal-d2 reveal-now">고난도 임플란트부터 치아교정·심미보철·일반 치과진료까지.<br>치과 전문의 협진 시스템을 바탕으로 정확하게 진단하고 필요한 치료를 제안합니다.</p>
        <div class="hero-actions reveal reveal-d3 reveal-now">
          <a href="/treatments" class="btn btn-primary">전체 진료 보기 <i class="fa-solid fa-arrow-right"></i></a>
          <a href="/reservation" class="btn btn-outline">상담·진단 예약</a>
        </div>
        <!-- §S20①: 원장칼럼·비포애프터·치료사례집 바로가기 (모바일 우선 노출) -->
        <nav class="hero-quick reveal reveal-d3 reveal-now" aria-label="콘텐츠 바로가기">
          <a href="/column" class="hero-quick-link" id="hero-link-column"><i class="fa-solid fa-pen-nib"></i> 원장칼럼</a>
          <a href="/cases" class="hero-quick-link" id="hero-link-cases"><i class="fa-solid fa-images"></i> 비포애프터</a>
          <a href="/casebook/" class="hero-quick-link" target="_blank" rel="noopener" id="hero-link-casebook"><i class="fa-solid fa-book"></i> 치료사례집</a>
        </nav>
        <div class="hh-meta reveal reveal-d4 reveal-now">
          <div class="item"><span class="num num-ko">협진</span><span class="lbl">치과 전문의 협진 시스템</span></div>
          <div class="item"><span class="num num-ko">수면</span><span class="lbl">의식하진정법(수면진료)</span></div>
          <div class="item"><span class="num"><span data-count="20" data-suffix=":30">20:30</span></span><span class="lbl">야간진료 (월·화·목)</span></div>
        </div>
      </div>
      <figure class="hh-figure reveal reveal-d2 reveal-now">
        <div class="hh-frame">
          <svg class="hh-frame-draw" viewBox="0 0 100 100" preserveAspectRatio="none" fill="none" aria-hidden="true">
            <rect class="hfd-rect" pathLength="1" x="0" y="0" width="100" height="100" vector-effect="non-scaling-stroke"/>
          </svg>
          <img class="hh-portrait" src="/static/img/doctors-main-20261104.webp" srcset="/static/img/doctors-main-20261104.webp 576w, /static/img/doctors-main-20261104@2x.webp 864w" sizes="(max-width: 820px) 92vw, 420px" alt="365올케어치과 의료진 — 권종진 명예원장(구강악안면외과 전문의), 권민수 대표원장(구강악안면외과·통합치의학과 전문의), 배수현 보철과 원장(보철과 전문의), 이긍지 교정과 원장(치과교정과 전문의)" width="576" height="1024" fetchpriority="high" />
        </div>
        <figcaption class="hh-caption"><span class="hh-cap-eng disp">치과 전문의 협진 시스템</span> 진단부터 수술·보철·유지관리까지 한 곳에서</figcaption>
      </figure>
    </div>
    <div class="hero-foot hh-foot">
      <span class="hero-live" id="heroLive"><span class="dot"></span><span class="txt">상태 확인 중</span></span>
      <span class="hh-rule" aria-hidden="true"><i class="hh-diamond"></i></span>
      <span class="hero-now" id="heroClock">--:--:-- KST</span>
    </div>
  </section>

  <!-- ============ 신뢰 마퀴 띠 ============ -->
  <div class="marquee" aria-hidden="true">
    <div class="marquee-track">
      <span>All-on-X · 안모 라인 회복</span><span>Biomimetic Dentistry</span><span>치과보철과 전문의</span><span>중장년 심미보철</span><span>자연치아 보존</span>
      <span>구강악안면외과＋통합치의학과 더블보드 전문의</span><span>교정과 전문의</span>
      <span>원내 기공실</span><span>수면 진료</span><span>야간 진료</span>
      <span>All-on-X · 안모 라인 회복</span><span>Biomimetic Dentistry</span><span>치과보철과 전문의</span><span>중장년 심미보철</span><span>자연치아 보존</span>
      <span>구강악안면외과＋통합치의학과 더블보드 전문의</span><span>교정과 전문의</span>
      <span>원내 기공실</span><span>수면 진료</span><span>야간 진료</span>
    </div>
  </div>

  <!-- ============ 강점 3대 포인트 (직설적 진료 중심 — 책 메타포 제거) ============ -->
  <section class="section keypoints-sec" id="why">
    <div class="container">
      ${raw(sectionHead('왜 365올케어치과인가', '<em>어려운 케이스</em>일수록,<br class="br-pc"> 전문의 진료가 필요합니다',
    '단순 식립을 넘어 진단·수술·보철의 전 과정을 전문의가 일관되게 책임집니다.<br class="br-pc"> 그 핵심을 세 가지로 정리했습니다.'))}
      <div class="keypoints-grid">
        ${raw(CLINIC.strengths.slice(0, 3).map((s, i) => `
          <article class="keypoint reveal reveal-d${i + 1}">
            <span class="kp-no">0${i + 1}</span>
            <span class="kp-ico">${iconHtml(s.icon)}</span>
            <h3 class="kp-title">${s.title}</h3>
            <p class="kp-desc">${s.desc}</p>
          </article>`).join(''))}
      </div>
    </div>
  </section>

  <!-- ============ 핵심 진료 ============ -->
  <section class="section" style="background:var(--ivory-2)" id="core-tx">
    <div class="container">
      ${raw(sectionHead('핵심 진료', '전문의가 <em>직접 맡는</em> 진료',
    '구강악안면외과·보철과·교정과·통합치의학과 전문의가 진단부터 수술·보철·사후관리까지 한 팀으로 책임집니다.'))}
      <div class="tx-feature">
        ${raw(CORE_TREATMENTS.map((t, i) => `
          <article class="tx-article reveal">
            <a href="/treatments/${t.slug}" class="tx-art-media tilt media-mask zoom-media" data-cursor-label="VIEW" aria-label="${t.name} 자세히 보기">
              <span class="tag">0${i + 1} · ${t.name}</span>
              <img src="${TX_IMAGES[t.slug] || '/static/img/interior.webp'}" alt="${t.name} 진료" loading="lazy">
              <span class="zm-label"><span class="zm-t">${TX_ENG[t.slug] || t.name}</span><span class="zm-go"><i class="fa-solid fa-arrow-right"></i></span></span>
            </a>
            <div class="tx-art-body">
              <span class="tx-no">0${i + 1}</span>
              <span class="tx-eng disp">${TX_ENG[t.slug] || ''}</span>
              <h3>${t.hero}</h3>
              <p>${t.intro}</p>
              <a href="/treatments/${t.slug}" class="link-arrow">자세히 보기 <i class="fa-solid fa-arrow-right"></i></a>
            </div>
          </article>`).join(''))}
      </div>
    </div>
  </section>

  <!-- 약수역 진료 안내 사진 카드 (2026-10-14) — /area/yaksu-* 6개, ItemList 와 1:1 -->
  <section class="section" id="yaksu-guide" aria-labelledby="yk-home-h">
    <div class="container">
      ${raw(YAKSU_CARD_CSS)}
      ${raw(sectionHead('약수역 진료 안내', '<span id="yk-home-h">약수역에서 많이 찾으시는 <em>여섯 가지 진료</em></span>',
    '약수역 5번 출구 도보 1분. 진료별 안내를 진료실 사진과 함께 정리했습니다.'))}
      ${raw(yaksuCardGrid('home'))}
    </div>
  </section>

  <!-- ============ 키네틱 디스플레이 띠 ============ -->
  <section class="kinetic" aria-hidden="true">
    <div class="kinetic-track">
      <span class="lit">Solving&nbsp;the&nbsp;Difficult&nbsp;Cases.</span><span class="out">Solving&nbsp;the&nbsp;Difficult&nbsp;Cases.</span>
      <span class="lit">Solving&nbsp;the&nbsp;Difficult&nbsp;Cases.</span><span class="out">Solving&nbsp;the&nbsp;Difficult&nbsp;Cases.</span>
    </div>
    <div class="kinetic-track">
      <span class="out">From&nbsp;Diagnosis&nbsp;to&nbsp;Recovery.</span><span class="lit">From&nbsp;Diagnosis&nbsp;to&nbsp;Recovery.</span>
      <span class="out">From&nbsp;Diagnosis&nbsp;to&nbsp;Recovery.</span><span class="lit">From&nbsp;Diagnosis&nbsp;to&nbsp;Recovery.</span>
    </div>
    <p class="kinetic-sub">진단부터 회복까지 — 어려운 케이스를 끝까지 해결하는 한 곳의 진료</p>
  </section>

  <!-- ============ 의료진 ============ -->
  <section class="section" id="doctors">
    <div class="container">
      ${raw(sectionHead('의료진', '<em>치과 전문의</em> 협진 시스템',
    '수술·보철·교정·턱관절까지 한 공간에서. 복잡한 케이스일수록 여러 전문 영역의 관점을 함께 반영합니다.'))}
      <div class="doc-grid doc-grid--home" id="homeDocGrid">
        ${raw(DOCTORS.map((d, i) => `
          <a href="/doctors/${d.slug}" class="doc-card reveal reveal-d${(i % 4) + 1}${d.isHead ? ' is-head' : ''}">
            <div class="doc-photo"><img src="${d.photo}" alt="${d.name} ${d.role}" loading="lazy" style="width:100%;height:100%;object-fit:cover;object-position:center 18%"></div>
            <div class="doc-body">
              <span class="role">${d.role}</span>
              <h3>${d.name}</h3>
              <p class="title-line">${d.titleLine}</p>
              <p class="doc-career">${d.cardLine || d.career[0]}</p>
              <div class="doc-tags">
                ${d.treatItems.map(docTag).join('')}
              </div>
            </div>
          </a>`).join(''))}
      </div>
      <!-- 모바일 전용: 가로 스와이프 위치 점 (대표원장 카드가 맨 앞) -->
      <div class="doc-dots" id="homeDocDots" aria-hidden="true">${raw(DOCTORS.map((_, i) => `<span${i === 0 ? ' class="on"' : ''}></span>`).join(''))}</div>
      <script>(function(){var g=document.getElementById('homeDocGrid'),d=document.getElementById('homeDocDots');if(!g||!d)return;var t=0;g.addEventListener('scroll',function(){if(t)return;t=requestAnimationFrame(function(){t=0;var x=g.getBoundingClientRect().left,cs=Array.prototype.slice.call(g.children).sort(function(a,b){return a.getBoundingClientRect().left-b.getBoundingClientRect().left}),best=0,min=1e9;cs.forEach(function(c,i){var v=Math.abs(c.getBoundingClientRect().left-x);if(v<min){min=v;best=i;}});for(var k=0;k<d.children.length;k++)d.children[k].className=k===best?'on':'';});},{passive:true});})();</script>

      <!-- 차별점 (옵션 B: 헤더 좌우 분할 + 강점 3×2 카드 그리드) -->
      <div class="why-allcare" style="margin-top:90px">
        <div class="why-head grid-2">
          <div class="reveal">
            <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> 전문의 진료의 차이</span>
            <h2 style="font-size:clamp(2rem,4vw,3.2rem);margin:22px 0 22px">왜 <em>전문의 진료</em>가<br>다른가</h2>
            <p style="color:var(--ink-soft,#5a6b78);line-height:1.8;max-width:460px">
              임플란트의 성패는 식립 그 자체보다 식립 이전의 진단에서 갈립니다.
              구강악안면외과 전문의가 진단·수술·보철의 전 과정을 일관되게 책임지는
              여섯 가지 강점으로 답합니다.
            </p>
            <a href="/mission" class="btn btn-outline" style="margin-top:28px">병원 이야기 더 보기 <i class="fa-solid fa-arrow-right"></i></a>
          </div>
          <div class="media-mask zoom-media reveal reveal-d2" data-drift="34" style="border-radius:var(--radius-lg);box-shadow:var(--shadow-lg)">
            <img src="/static/img/interior.webp" alt="365올케어치과 대기 라운지 — 약수역 더그레이스빌딩 4층" style="aspect-ratio:3/2;object-fit:cover;width:100%" loading="lazy">
            <span class="zm-label"><span class="zm-t">대기 라운지</span></span>
          </div>
        </div>
        <dl class="why-grid reveal reveal-d1">
          ${raw(CLINIC.strengths.map((s, i) => `
            <div class="why-card">
              <span class="why-no">0${i + 1}</span>
              <span class="why-ico">${iconHtml(s.icon)}</span>
              <dt>${s.title}</dt>
              <dd>${s.desc}</dd>
            </div>`).join(''))}
        </dl>
      </div>

      <!-- 원내 디지털 기공실 — '상주 기공사' 주장을 실제 장비로 증명 (§L: 자료1.docx 원내 기공실 강점) -->
      <div class="lab-gallery reveal" style="margin-top:90px">
        <div style="text-align:center;margin-bottom:38px">
          <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> 원내 기공실</span>
          <h2 style="font-size:clamp(1.8rem,3.4vw,2.7rem);margin:18px 0 14px">원내 디지털 기공실</h2>
          <p style="max-width:620px;margin:0 auto;color:var(--ink-soft,#5a6b78);line-height:1.75">
            보철물을 외부에 맡기지 않습니다. 상주 기공사가 CAD 설계부터 밀링·소성·3D 프린팅까지
            원내에서 직접 제작해, 환자의 입에 맞을 때까지 빠르게 다듬습니다.
          </p>
        </div>
        <div class="lab-grid">
          <figure class="lab-cell lab-cell--wide">
            <img src="/static/img/lab-cad.webp" alt="원내 기공실 상주 기공사가 3Shape CAD 프로그램으로 보철물을 디지털 디자인하는 모습" loading="lazy">
            <figcaption>디지털 디자인</figcaption>
          </figure>
          <figure class="lab-cell">
            <img src="/static/img/lab-mill.webp" alt="원내 기공실 지르코니아 밀링 머신" loading="lazy">
            <figcaption>지르코니아 밀링</figcaption>
          </figure>
          <figure class="lab-cell">
            <img src="/static/img/lab-furnace.webp" alt="원내 기공실 포세린 소성 가마" loading="lazy">
            <figcaption>포세린 소성 가마</figcaption>
          </figure>
          <figure class="lab-cell">
            <img src="/static/img/lab-printer.webp" alt="원내 기공실 치과용 3D 프린터" loading="lazy">
            <figcaption>3D 프린팅</figcaption>
          </figure>
          <figure class="lab-cell">
            <img src="/static/img/lab-scan.webp" alt="구강 스캐너로 환자의 치아를 디지털 스캔해 모니터에 3D로 확인하는 모습" loading="lazy">
            <figcaption>디지털 스캔</figcaption>
          </figure>
        </div>
      </div>
    </div>
  </section>

  <!-- ============ 진료 기반 숫자 ============ -->
  <section class="section-sm stats-band" id="facts">
    <div class="container">
      <div class="ch-band-head reveal">
        <span class="sec-kicker sec-kicker--on-dark"><i class="hh-diamond" aria-hidden="true"></i> 진료 환경</span>
        <svg class="cb-orna" viewBox="0 0 120 12" fill="none" aria-hidden="true">
          <line class="co-line" pathLength="1" x1="0" y1="6" x2="48" y2="6"/>
          <path class="cb-dia" d="M60 1 L65 6 L60 11 L55 6 Z"/>
          <line class="co-line co-line2" pathLength="1" x1="72" y1="6" x2="120" y2="6"/>
        </svg>
        <h2>진료의 기반</h2>
        <p>복잡한 케이스를 끝까지 살피는 진료 환경입니다.</p>
      </div>
      <div class="stats-grid">
        <div class="stat reveal"><div class="num"><span data-count="7">7</span><span class="num-unit">개 과목</span></div><div class="lbl">4인의 전문의</div></div>
        <div class="stat reveal reveal-d1"><div class="num"><span data-count="4">4</span><span class="num-unit">명의 전문의</span></div><div class="lbl">구강악안면외과·통합치의학과<br>보철과·교정과</div></div>
        <div class="stat reveal reveal-d2"><div class="num"><span data-count="1">1</span><span class="num-unit">분</span></div><div class="lbl">3·6호선 약수역 도보</div></div>
        <div class="stat reveal reveal-d3"><div class="num"><span data-count="17">17</span><span class="num-unit">개 지역</span></div><div class="lbl">전국 시·도에서 찾아오는 치과</div></div>
      </div>
      <div class="reveal reveal-d3" style="text-align:center;margin-top:42px">
        <a href="/cases" class="btn btn-ghost">비포 / 애프터 이야기 보기 <i class="fa-solid fa-arrow-right"></i></a>
      </div>
    </div>
  </section>

  <!-- ============ 진료 여정 (페이션트 퍼널 프로세스) ============ -->
  <section class="section journey-sec" id="ch-journey">
    <div class="container">
      <div class="reveal" style="text-align:center;margin-bottom:54px">
        <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> 진료 과정</span>
        <h2 style="font-size:clamp(1.7rem,4vw,2.4rem);margin:14px 0 12px">처음 오신 순간부터, <em>오래도록 곁에</em></h2>
        <p style="color:var(--gray-600);max-width:600px;margin:0 auto">365올케어치과는 한 번의 치료로 끝나지 않습니다. 인지부터 사후관리까지, 흩어지지 않는 다섯 단계로 함께합니다.</p>
      </div>
      <ol class="journey-track">
        ${raw(CLINIC.journey.map((j, i) => `
          <li class="journey-step reveal reveal-d${(i % 4) + 1}">
            <div class="js-line" aria-hidden="true"></div>
            <div class="js-node">${iconHtml(j.icon)}</div>
            <div class="js-body">
              <span class="js-no">STEP ${j.step}</span>
              <h3 class="js-title">${j.title}</h3>
              <p class="js-desc">${j.desc}</p>
            </div>
          </li>`).join(''))}
      </ol>
    </div>
  </section>

  <!-- ============ 대표 치료 사례 (실제 진료 경험 기반 — 의료광고법 준수) ============ -->
  <section class="section cases-sec" id="ch-cases" style="background:var(--ivory-2)">
    <div class="container">
      <div class="reveal" style="text-align:center;margin-bottom:28px">
        <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> 대표 치료 사례</span>
        <h2 style="font-size:clamp(1.7rem,4vw,2.4rem);margin:14px 0 10px">끝까지 <em>해결 방법</em>을 찾은 진료</h2>
        <p class="answer-box" style="max-width:680px;margin:0 auto">단순히 많은 케이스를 진행하는 병원이 아니라, 어려운 케이스일수록 정확한 진단과 수술 계획으로 끝까지 해결 방법을 찾고, 환자의 불안과 부담까지 함께 고려하는 진료를 지향합니다.</p>
      </div>
      <div class="cases-grid">
        ${raw(CLINIC.cases.map((cs, i) => `
          <article class="case-card reveal reveal-d${(i % 2) + 1}">
            <header class="case-head">
              <span class="case-tag">${iconHtml(cs.icon)} ${cs.tag}</span>
              <h3 class="case-title">${cs.title}</h3>
              <p class="case-sub">${cs.sub}</p>
            </header>
            <div class="case-body">
              <div class="case-step"><span class="case-step-label">상황</span><p>${cs.before}</p></div>
              <div class="case-step"><span class="case-step-label">진료</span><p>${cs.process}</p></div>
              <div class="case-step"><span class="case-step-label">결과</span><p>${cs.result}</p></div>
            </div>
            ${/* 2026-10-15: 환자 발언 인용(cs.voice)은 의료법상 치료경험담 소지가 있어 비노출 — 데이터는 보존 */ ''}
          </article>`).join(''))}
      </div>
      <p class="reviews-note reveal">※ 위 사례는 실제 진료 경험을 바탕으로 환자 동의를 받아 재구성한 것으로, 치료 결과는 환자 개인의 상태에 따라 차이가 있을 수 있습니다.</p>
    </div>
  </section>

  <!-- ============ 증상별 안내 (스토리 네비게이터 — 하단 보조 도구로 이동) ============ -->
  <section class="section story-nav" id="symptoms">
    <div class="container">
      ${raw(sectionHead('증상별 안내', '지금 가장 불편한 곳은 <em>어디</em>인가요?',
    '증상을 골라주세요. 전문의가 어떤 진단과 치료로 접근하는지 바로 안내해 드립니다.'))}
      <div class="sn-chips reveal reveal-d2" role="tablist" aria-label="불편 증상 선택">
        ${raw(STORY_BRANCHES.map((b, i) => `
          <button class="sn-chip${i === 0 ? ' on' : ''}" data-branch="${b.id}" role="tab" aria-selected="${i === 0}">
            ${iconHtml(b.icon, 'tx-svg-inline')} ${b.chip}
          </button>`).join(''))}
      </div>
      <div class="sn-stage reveal reveal-d3">
        ${raw(STORY_BRANCHES.map((b, i) => `
          <article class="sn-card${i === 0 ? ' active' : ''}" data-branch-card="${b.id}" role="tabpanel">
            <div class="sn-body">
              <span class="sn-tag disp">${b.chip}</span>
              <p class="sn-empathy">"${b.empathy}"</p>
              <p class="sn-guide">${b.guide}</p>
              <div class="sn-faq">
                <span class="q"><i class="fa-solid fa-circle-question"></i> ${b.faq.q}</span>
                <span class="a">${b.faq.a}</span>
              </div>
            </div>
            <div class="sn-links">
              <a href="/treatments/${b.treatment}" class="sn-link main">
                <span class="t">관련 진료</span>
                <strong>${b.treatmentName} <i class="fa-solid fa-arrow-right"></i></strong>
              </a>
              <a href="/doctors/${b.doctor}" class="sn-link">
                <span class="t">담당 전문의</span>
                <strong>${b.doctorName} <i class="fa-solid fa-arrow-right"></i></strong>
              </a>
              <a href="/cases?cat=${b.treatment}" class="sn-link">
                <span class="t">진료 사례</span>
                <strong>사례 보기 <i class="fa-solid fa-arrow-right"></i></strong>
              </a>
              <a href="/reservation" class="btn btn-accent sn-cta">이 증상으로 상담 예약 <i class="fa-solid fa-arrow-right"></i></a>
            </div>
          </article>`).join(''))}
      </div>
    </div>
  </section>

  <!-- ============ 구강나이 자가진단 미니앱 배너 ============ -->
  <section class="section oral-check-sec" id="oral-check" style="padding-top:0">
    <div class="container">
      <a class="oral-check-band reveal" href="https://allcare-oral-check.netlify.app/" target="_blank" rel="noopener noreferrer" aria-label="1분 구강 셀프 스캔 — 내 구강나이 확인하기 (새 창)">
        <div class="occ-left">
          <span class="occ-eyebrow disp"><i class="fa-solid fa-stopwatch"></i> 1분 구강 셀프 스캔</span>
          <h2 class="occ-title">내 <em>구강나이</em>는 몇 살일까?</h2>
          <p class="occ-lead">60초 셀프 스캔으로 내 치아·잇몸 상태를 리포트로 확인해 보세요. 365올케어치과 의료진이 만든 무료 자가진단입니다.</p>
          <span class="occ-cta">지금 무료로 확인하기 <i class="fa-solid fa-arrow-right"></i></span>
        </div>
        <div class="occ-right" aria-hidden="true">
          <svg class="occ-dial" viewBox="0 0 120 120" fill="none">
            <circle cx="60" cy="60" r="52" stroke="rgba(255,255,255,.25)" stroke-width="2"/>
            <circle cx="60" cy="60" r="38" stroke="rgba(255,255,255,.4)" stroke-width="1.5" stroke-dasharray="4 5"/>
            <line x1="60" y1="60" x2="96" y2="38" stroke="var(--ivory)" stroke-width="3" stroke-linecap="round"/>
            <circle cx="60" cy="60" r="6" fill="var(--ivory)"/>
          </svg>
        </div>
      </a>
    </div>
  </section>

  <!-- ============ 일상 관리 (진료시간 / 오시는 길 + 일반 진료) ============ -->
  <section class="section" style="background:var(--ivory-2)" id="daily">
    <div class="container">
      ${raw(sectionHead('일상 관리', '큰 치료부터 <span class="nobr"><em>일상 관리</em>까지</span>',
    '고난도 수술만이 아니라, 충치·잇몸·검진 같은 일상 진료까지 한 곳에서 이어서 관리합니다.'))}

      <div class="tx-sub-grid">
        ${raw(SUB_TREATMENTS.map((t, i) => `
          <a href="/treatments/${t.slug}" class="tx-sub reveal reveal-d${(i % 3) + 1}">
            <span class="ico">${txIcon(t.slug, t.icon)}</span>
            <span><strong>${t.name}</strong><br><span>${truncate(t.short, 26)}</span></span>
          </a>`).join(''))}
      </div>

      <div class="grid-2 visit-grid" style="margin-top:80px">
        <div class="reveal">
          <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> 진료시간</span>
          <h2 style="font-size:clamp(1.7rem,3.5vw,2.4rem);margin:18px 0 24px">언제 오시면 되나요?</h2>
          <div style="background:#fffeee;border-radius:var(--radius-lg);border:1px solid var(--line);overflow:hidden;box-shadow:var(--shadow-sm)">
            ${raw(CLINIC.hours.map(h => `
              <div style="display:flex;justify-content:space-between;padding:15px 22px;border-bottom:1px solid var(--line-soft)">
                <span style="font-weight:600;color:${h.night ? 'var(--mint)' : 'var(--ink-soft)'}">${h.day}${h.night ? ' <span style="font-size:12px;background:var(--mint);color:#fffeee;padding:2px 8px;border-radius:999px;margin-left:6px">야간</span>' : ''}</span>
                <span style="color:var(--gray-600)">${h.time}</span>
              </div>`).join(''))}
            <div style="display:flex;justify-content:space-between;padding:15px 22px;background:var(--ivory-2)">
              <span style="font-weight:600;color:var(--gold-600)"><i class="fa-solid fa-utensils" style="font-size:12px"></i> 점심시간</span>
              <span style="color:var(--gray-600)">${CLINIC.lunch}</span>
            </div>
            <div style="display:flex;justify-content:space-between;padding:15px 22px;background:var(--ivory-2);border-top:1px solid var(--line-soft)">
              <span style="font-weight:600;color:var(--gold-600)"><i class="fa-solid fa-utensils" style="font-size:12px"></i> 저녁시간</span>
              <span style="color:var(--gray-600)">${CLINIC.dinner}</span>
            </div>
          </div>
          <p style="margin-top:14px;font-size:13px;color:var(--gray-500)"><i class="fa-solid fa-circle-info text-mint"></i> 토·일·공휴일은 점심시간 없이 진료합니다.</p>
          <p style="margin-top:8px;font-size:14px;color:var(--gray-600)"><i class="fa-solid fa-circle-info text-mint"></i> ${CLINIC.hoursNote}</p>
          <p style="margin-top:10px;font-size:13px;color:var(--gray-500);line-height:1.6"><i class="fa-solid fa-square-parking text-mint"></i> <strong>주차 안내</strong> — ${CLINIC.parking.summary}</p>
        </div>
        <div class="reveal reveal-d2 visit-col">
          <span class="sec-kicker"><i class="hh-diamond" aria-hidden="true"></i> 오시는 길</span>
          <h2 style="font-size:clamp(1.7rem,3.5vw,2.4rem);margin:18px 0 24px">${CLINIC.directions}</h2>
          <div class="inlink-box" style="background:var(--navy-900);color:#fffeee">
            <div style="display:flex;gap:14px;margin-bottom:18px"><i class="fa-solid fa-location-dot" style="color:var(--gold-300);font-size:20px;margin-top:3px"></i><div><strong style="display:block;font-size:17px;margin-bottom:4px">${CLINIC.name}</strong>${CLINIC.address}</div></div>
            <div style="display:flex;gap:14px;margin-bottom:18px"><i class="fa-solid fa-train-subway" style="color:var(--gold-300);font-size:20px;margin-top:3px"></i><div>${CLINIC.subway}</div></div>
            <div style="display:flex;gap:14px"><i class="fa-solid fa-phone" style="color:var(--gold-300);font-size:20px;margin-top:3px"></i><a href="tel:${CLINIC.phoneRaw}" style="font-weight:700;font-size:18px">${CLINIC.phone}</a></div>
            <div class="pay-chips" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:18px">
              ${raw(CLINIC.payments.map(p => `<span class="pay-chip" title="${p.desc}">${iconHtml(p.icon)} ${p.name}</span>`).join(''))}
            </div>
            ${CLINIC.sns.kakao ? raw(`<a href="${CLINIC.sns.kakao}" class="btn btn-kakao" target="_blank" rel="noopener" style="width:100%;justify-content:center;margin-top:14px"><i class="fa-solid fa-comment"></i> 카카오톡으로 빠른 상담</a>`) : ''}
            <a href="/directions" class="btn btn-accent" style="width:100%;justify-content:center;margin-top:14px">오시는 길 자세히 보기 <i class="fa-solid fa-arrow-right"></i></a>
          </div>
          <!-- 2026-10-15 원장 요청: 주소 박스 아래 빈 공간 → 지도(정적 이미지·lazy, 외부 iframe/스크립트 없음) + 카카오맵·네이버 지도 버튼. /directions 와 같은 카카오 정적 지도 -->
          <div class="home-map">
            <a href="https://map.kakao.com/link/map/2031808279" target="_blank" rel="noopener" class="home-map-img" aria-label="카카오맵에서 365올케어치과 위치 크게 보기">
              <img src="https://staticmap.kakao.com/map/mapservice?FORMAT=PNG&SCALE=1.25&MX=502500&MY=1126113&S=0&IW=800&IH=500&LANG=0&COORDSTM=WCONGNAMUL&logo=kakao_logo" alt="365올케어치과 위치 지도 — 서울 중구 동호로 171 더그레이스빌딩 4층, 약수역 5번 출구 도보 1분" width="800" height="500" loading="lazy" decoding="async">
            </a>
            <div class="home-map-pin" aria-hidden="true"><span>365올케어치과 4층</span><i class="fa-solid fa-location-dot"></i></div>
            <div class="home-map-links">
              <a href="https://map.kakao.com/link/to/2031808279" target="_blank" rel="noopener" class="hm-btn hm-kakao"><i class="fa-solid fa-route"></i> 카카오맵 길찾기</a>
              <a href="https://map.naver.com/p/search/${encodeURIComponent('365올케어치과의원 약수역')}" target="_blank" rel="noopener" class="hm-btn hm-naver"><i class="fa-solid fa-map-location-dot"></i> 네이버 지도</a>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>

  <!-- ============ CTA — 상담·예약 (직설적) ============ -->
  <section class="section" style="padding-top:0" id="cta">
    <div class="container">
      <div class="cta-band reveal epilogue-band">
        <svg class="cta-ring" viewBox="0 0 100 100" fill="none" aria-hidden="true">
          <path class="cr-arc" pathLength="1" d="M 78.8 21.2 A 41 41 0 1 0 91 50" vector-effect="non-scaling-stroke"/>
          <circle class="cr-dot" cx="88" cy="14" r="2.2"/>
        </svg>
        <span class="kicker" style="color:var(--gold-300);display:block;margin-bottom:18px">상담·진단 예약</span>
        <h2>어렵다고 들으셨던 케이스,<br>먼저 정확하게 진단받아 보세요</h2>
        <p>구강악안면외과 전문의가 직접 상태를 확인하고, 가능한 치료 방법을 솔직하게 안내해 드립니다.</p>
        <div class="actions">
          <a href="/reservation" class="btn btn-accent"><i class="fa-solid fa-calendar-check"></i> 상담·진단 예약하기</a>
          <a href="tel:${CLINIC.phoneRaw}" class="btn btn-ghost"><i class="fa-solid fa-phone"></i> ${CLINIC.phone}</a>
        </div>
      </div>
    </div>
  </section>
  `

  const meta = {
    title: '365올케어치과 | 약수역 임플란트·교정·심미보철·수면치료·전문의 협진 시스템',
    description: '약수역 5번 출구 365올케어치과. 치과 전문의 협진 시스템으로 임플란트·치아교정·심미보철·일반진료를 진단부터 살핍니다. 수면진료·야간진료 운영.',
    path: '/',
    ogImage: `https://${CLINIC.domain}/static/og/home/main.jpg`,
    preloadImage: '/static/img/doctors-main-20261104.webp',
    keywords: '약수역 치과,약수역 임플란트,약수역 교정,약수역 심미보철,365올케어치과,약수동 치과,중구 치과',
    schema: [
      organizationSchema(),
      websiteSchema(),
      faqSchema([
        ...CLINIC.strengths.map(s => ({ q: s.head, a: s.desc })),
        ...STORY_BRANCHES.slice(0, 4).map(b => b.faq),
      ]),
      speakableSchema(['.answer-box', 'h1', 'h2']),
      yaksuCardItemList(`https://${CLINIC.domain}/`),
    ].filter(Boolean),
    immersive: true,
  }
  return Page(meta, body)
}
