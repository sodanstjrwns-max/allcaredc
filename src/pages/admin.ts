import { html, raw } from 'hono/html'
import { STYLE_V, APP_V } from '../lib/asset-version'
import { CLINIC, DOCTORS, COLUMN_CATEGORIES, columnCategoryName, type PriceGroup, type ColumnCategory } from '../data/clinic'
import { eventStatus, popupEvents } from './event'
import { POPUP_MAX, kstToday, allActivePopupNotices } from './notice'
import { isLive, msToKstInput } from '../lib/store'
import { caseCategoryName, defaultCaseCategories, type CaseCategory } from '../lib/case-categories'
import { type Schedule, daysInMonth, stateOf, defaultState, scheduleVersion, isHoliday, DAY_STATES, CAL_W, CAL_H, CUSTOM_LABEL_MAX } from '../lib/schedule'

// ── 게시 상태 · 예약 발행 공통 (2026-11-04 원장 요청) ──
// 목록 배지: 임시저장 / 비공개 / 예약(시각) / 게시
export function pubBadge(x: any): string {
  if (x?.status === 'draft' || (x?.published === false && !x?.status)) return '<span class="badge done">임시저장</span>'
  if (x?.status === 'private') return '<span class="badge done" style="background:#f3e3e3;color:#a33">비공개</span>'
  if (x?.publishAt && Number(x.publishAt) > Date.now()) {
    const t = new Date(Number(x.publishAt)).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' })
    return `<span class="badge" style="background:#fbf3e6;color:#8a6a35"><i class="fa-regular fa-clock" style="font-size:10px;margin-right:3px"></i>예약 ${t}</span>`
  }
  return '<span class="badge new">게시</span>'
}
// 입력 블록: 게시 / 임시저장 / 비공개 + 예약 발행 일시
function pubBlock(x: any, hint = ''): string {
  const st = x?.status === 'draft' ? 'draft' : x?.status === 'private' ? 'private' : 'public'
  const r = (v: string, label: string, desc: string) => `<label class="checkbox-row" style="display:flex;gap:8px;align-items:flex-start;margin-bottom:6px;cursor:pointer"><input type="radio" name="pubStatus" value="${v}"${st === v ? ' checked' : ''} style="margin-top:4px"> <span><strong>${label}</strong> <span style="font-size:12px;color:var(--gray-600)">${desc}</span></span></label>`
  return `<div class="field pub-box" style="background:#f7f4ec;border:1px solid var(--line,#e6e0d2);border-radius:8px;padding:16px 18px 12px;margin:6px 0 16px">
    <p style="font-weight:700;margin-bottom:10px"><i class="fa-solid fa-eye" style="color:var(--gold,#b08d57);margin-right:6px"></i>게시 상태</p>
    ${r('public', '게시', '홈페이지에 공개')}
    ${r('draft', '임시저장', '작성 중 · 홈페이지에 안 보임')}
    ${r('private', '비공개', '검토·보류 · 홈페이지에 안 보임')}
    <div style="margin-top:10px">
      <label style="font-size:13px;color:var(--gray-600)">예약 발행 일시 <span style="opacity:.7">(게시 상태일 때만 · 비우면 저장 즉시 공개)</span></label>
      <input type="datetime-local" name="publishAt" value="${msToKstInput(x?.publishAt)}" style="margin-top:6px;max-width:260px">
      ${hint ? `<p style="font-size:12px;color:var(--gray-600);margin-top:6px">${hint}</p>` : ''}
    </div>
  </div>`
}

// 공지·이벤트 이미지: 고르는 즉시 브라우저에서 용량을 줄여 올린다 (2026-11-09).
// 원본 PNG 2MB가 그대로 올라가 홈 팝업 그림이 늦게 뜨던 것 — 긴 변 1600px·JPG(품질 0.85)로 바꿔 input.files를 교체.
// 투명 배경은 WebP로(지원 안 하면 원본 유지), GIF·SVG·작은 파일(300KB 미만)·실패 시 원본 그대로.
const ADMIN_SHRINK_JS = `
(function(){
  if(!window.createImageBitmap||!window.DataTransfer||!window.File) return;
  function fmt(n){ return n>=1048576 ? (n/1048576).toFixed(1)+'MB' : Math.round(n/1024)+'KB'; }
  function shrink(file,maxSide){
    return new Promise(function(resolve){
      try{
        // 2026-11-17 원장 11/16 'WebP 미변환': 20KB 넘는 사진은 전부 WebP 로(못 하는 브라우저는 투명 없으면 JPG)
        if(!/^image\\/(png|jpeg|bmp)$/i.test(file.type)||file.size<20*1024) return resolve(file);
        createImageBitmap(file).then(function(bmp){
          var w=bmp.width,h=bmp.height,s=Math.min(1,maxSide/Math.max(w,h));
          var cw=Math.max(1,Math.round(w*s)),ch=Math.max(1,Math.round(h*s));
          var cv=document.createElement('canvas'); cv.width=cw; cv.height=ch;
          var ctx=cv.getContext('2d'); ctx.drawImage(bmp,0,0,cw,ch);
          var alpha=false;
          if(/png|webp/i.test(file.type)){
            var d=ctx.getImageData(0,0,cw,ch).data,step=Math.max(4,Math.floor(d.length/4/40000)*4);
            for(var i=3;i<d.length;i+=step){ if(d[i]<255){ alpha=true; break; } }
          }
          var base=(file.name||'image').replace(/\\.[^.]+$/,'');
          function done(b,type,ext){ try{ resolve(new File([b],base+ext,{type:type})); }catch(e){ resolve(file); } }
          cv.toBlob(function(b){
            if(b&&b.type==='image/webp'&&b.size<file.size) return done(b,'image/webp','.webp');
            if(alpha) return resolve(file);
            cv.toBlob(function(j){
              if(!j||j.type!=='image/jpeg'||j.size>=file.size) return resolve(file);
              done(j,'image/jpeg','.jpg');
            },'image/jpeg',0.85);
          },'image/webp',0.82);
        }).catch(function(){ resolve(file); });
      }catch(e){ resolve(file); }
    });
  }
  document.addEventListener('change',function(e){
    var inp=e.target;
    if(!inp||inp.type!=='file'||!/^(imageFile|panoBefore|panoAfter|intraBefore|intraAfter)$/.test(inp.name)) return;
    var files=Array.prototype.slice.call(inp.files||[]); if(!files.length) return;
    var btns=inp.form?Array.prototype.slice.call(inp.form.querySelectorAll('button[type=submit],button:not([type])')).filter(function(x){ return !x.disabled; }):[];
    var note=inp.parentNode.querySelector('.shrink-note');
    if(!note){ note=document.createElement('p'); note.className='shrink-note'; note.setAttribute('role','status'); note.style.cssText='font-size:12px;color:var(--gray-600);margin-top:6px'; inp.parentNode.appendChild(note); }
    var before=files.reduce(function(a,f){return a+f.size;},0);
    btns.forEach(function(b){ b.disabled=true; }); note.textContent='사진 용량 줄이는 중…';
    Promise.all(files.map(function(f){ return shrink(f,1600); })).then(function(list){
      var changed=list.some(function(f,i){ return f!==files[i]; });
      if(changed){ try{ var dt=new DataTransfer(); list.forEach(function(f){ dt.items.add(f); }); inp.files=dt.files; changed=inp.files.length===list.length&&inp.files[0].size===list[0].size; }catch(err){ changed=false; } }
      var after=changed?list.reduce(function(a,f){return a+f.size;},0):before;
      note.textContent=changed?('자동으로 용량을 줄였습니다: '+fmt(before)+' → '+fmt(after)):(before>1048576?('용량이 큰 파일입니다('+fmt(before)+'). 줄이지 못해 그대로 올라갑니다.'):'');
    }).catch(function(){ note.textContent=''; }).then(function(){ btns.forEach(function(b){ b.disabled=false; }); });
  });
})();`

// 관리자 셸 (사이드바)
function adminShell(active: string, title: string, content: any) {
  const nav = [
    ['dashboard', '대시보드', 'gauge-high', '/admin'],
    ['stats', '사이트 통계', 'chart-line', '/admin/stats'],
    ['reservations', '예약 관리', 'calendar-check', '/admin/reservations'],
    ['cases', '비포애프터', 'images', '/admin/cases'],
    ['case-categories', '비포애프터 카테고리', 'tags', '/admin/case-categories'],
    ['columns', '원장 칼럼', 'pen-nib', '/admin/columns'],
    ['column-categories', '칼럼 카테고리', 'tags', '/admin/column-categories'],
    ['notices', '공지사항', 'bullhorn', '/admin/notices'],
    ['events', '이벤트', 'gift', '/admin/events'],
    ['pricing', '비급여 수가', 'won-sign', '/admin/pricing'],
    ['members', '회원 관리', 'users', '/admin/members'],
    ['schedule', '진료일정', 'calendar-days', '/admin/schedule'],
    ['settings', '알림 설정', 'bell', '/admin/settings'],
  ]
  return html`<!DOCTYPE html>
<html lang="ko"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title} | 365올케어치과 관리자</title>
<meta name="robots" content="noindex, nofollow">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.5.1/css/all.min.css">
<link rel="stylesheet" href="/static/style.css?v=${STYLE_V}">
<style>
  body{background:var(--gray-100)}
  .admin-wrap{display:grid;grid-template-columns:250px 1fr;min-height:100vh}
  .admin-side{background:var(--brand-deep);color:#fffeee;padding:24px 0}
  .admin-side .brand{padding:0 24px 24px;font-weight:800;font-size:20px;display:flex;align-items:center;gap:10px;border-bottom:1px solid rgba(255,255,255,.08);margin-bottom:16px}
  .admin-side a{display:flex;align-items:center;gap:12px;padding:13px 24px;color:rgba(255,255,255,.7);font-weight:600;transition:.25s}
  .admin-side a:hover,.admin-side a.active{background:rgba(255,255,255,.07);color:#fffeee;border-right:3px solid var(--brand-accent)}
  .admin-main{padding:36px 40px}
  .admin-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:30px}
  .admin-head h1{font-size:1.8rem}
  .admin-card{background:#fffeee;border-radius:16px;padding:28px;box-shadow:var(--shadow-sm);border:1px solid var(--gray-100);margin-bottom:24px}
  .stat-cards{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin-bottom:30px}
  .stat-box{background:#fffeee;border-radius:16px;padding:24px;box-shadow:var(--shadow-sm);border:1px solid var(--gray-100)}
  .stat-box .n{font-size:2.2rem;font-weight:800;color:var(--brand)}
  .stat-box .l{color:var(--gray-600);font-size:14px}
  table{width:100%;border-collapse:collapse}
  th,td{text-align:left;padding:12px 14px;border-bottom:1px solid var(--gray-100);font-size:14px}
  th{color:var(--gray-600);font-weight:700;font-size:12px;text-transform:uppercase}
  .badge{padding:4px 10px;border-radius:999px;font-size:12px;font-weight:700}
  .badge.new{background:#e6f7f5;color:#0d8174}
  .badge.done{background:var(--gray-100);color:var(--gray-600)}
  .btn-sm{padding:7px 14px;font-size:13px;border-radius:8px;font-weight:600}
  @media(max-width:768px){.admin-wrap{grid-template-columns:1fr}.admin-side{display:none}.stat-cards{grid-template-columns:1fr 1fr}.admin-main{padding:20px}}

  /* ===== 슈퍼 칼럼 에디터 ===== */
  .editor-layout{display:grid;grid-template-columns:minmax(0,1fr) 340px;gap:22px;align-items:start}
  @media(max-width:1100px){.editor-layout{grid-template-columns:1fr}}
  .editor-side .admin-card{margin-bottom:18px}
  /* 리치 툴바 */
  .rte-toolbar{display:flex;align-items:center;flex-wrap:wrap;gap:4px;padding:8px 14px;border-top:1px solid var(--gray-100);border-bottom:1px solid var(--gray-100);background:#fbf8f0;position:sticky;top:0;z-index:5}
  .rte-group{display:flex;gap:2px}
  .rte-toolbar button{width:34px;height:34px;border:1px solid transparent;border-radius:7px;background:transparent;cursor:pointer;font-size:14px;color:var(--brand-deep,#062741);display:flex;align-items:center;justify-content:center;transition:.15s}
  .rte-toolbar button:hover{background:#fff;border-color:var(--gray-100);color:var(--brand-accent,#b08d57)}
  .rte-sep{width:1px;height:22px;background:var(--gray-100);margin:0 4px}
  .rte-spacer{flex:1}
  .rte-count{font-size:12px;color:var(--gray-600);white-space:nowrap}
  /* 편집 영역 */
  .rte-editor{min-height:420px;padding:26px;outline:none;font-size:1rem;line-height:1.85;transition:background .2s}
  .rte-editor:empty:before{content:attr(data-placeholder);color:var(--gray-400)}
  .rte-editor.rte-dragover{background:rgba(176,141,87,.07);box-shadow:inset 0 0 0 2px var(--brand-accent,#b08d57)}
  .rte-editor h2{font-size:1.5rem;margin:1.2em 0 .5em}
  .rte-editor h3{font-size:1.2rem;margin:1em 0 .4em}
  .rte-editor blockquote{border-left:3px solid var(--brand-accent,#b08d57);padding-left:16px;color:var(--gray-600);font-style:italic;margin:1em 0}
  .rte-editor .answer-box{background:#fbf3e6;border:1px solid #e7d5b6;border-radius:10px;padding:16px 18px;margin:1em 0;font-weight:600}
  .rte-editor figure.column-figure{margin:1.2em 0;text-align:center}
  .rte-editor figure.column-figure img{max-width:100%;border-radius:10px;cursor:pointer}
  .rte-editor figure.column-figure figcaption{font-size:13px;color:var(--gray-600);margin-top:6px}
  .rte-editor img{max-width:100%}
  .rte-statusbar{padding:10px 16px;border-top:1px solid var(--gray-100);font-size:12.5px;color:var(--gray-600);background:#fbf8f0}
  /* SEO 카드 */
  .seo-card .field{margin-bottom:14px}
  .seo-score{margin-left:auto;font-size:14px;font-weight:800;min-width:38px;height:38px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:#fff;background:#aaa}
  .seo-score.good{background:#1f7a4d}.seo-score.mid{background:#d49a16}.seo-score.low{background:#c0392b}
  .seo-score:after{content:''}
  .serp-preview{background:#fff;border:1px solid var(--gray-100);border-radius:10px;padding:12px 14px;margin-bottom:16px}
  .serp-url{font-size:12px;color:#5f6368}
  .serp-title{color:#1a0dab;font-size:16px;line-height:1.3;margin:2px 0;font-weight:500}
  .serp-desc{color:#4d5156;font-size:12.5px;line-height:1.5}
  .ch-count{font-size:11px;font-weight:600;color:var(--gray-400);margin-left:6px}
  .ch-count.ok{color:#1f7a4d}.ch-count.over{color:#c0392b}
  .seo-checklist{margin-top:8px;border-top:1px solid var(--gray-100);padding-top:12px}
  .seo-chk{font-size:12.5px;padding:4px 0;display:flex;align-items:center;gap:7px}
  .seo-chk.on{color:#1f7a4d}.seo-chk.off{color:var(--gray-400)}
  .seo-chk i{font-size:12px}
  /* FAQ */
  .faq-row{display:grid;grid-template-columns:1fr auto;gap:8px;align-items:start;margin-bottom:12px;padding-bottom:12px;border-bottom:1px dashed var(--gray-100)}
  .faq-row .faq-q{grid-column:1/2}
  .faq-row .faq-a{grid-column:1/2;min-height:60px}
  .faq-row .faq-del{grid-row:1/3;grid-column:2/3;align-self:center}
  /* 미리보기 모달 */
  .preview-modal[hidden]{display:none}
  .preview-modal{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px}
  .pm-backdrop{position:absolute;inset:0;background:rgba(6,39,65,.6)}
  .pm-card{position:relative;background:#fffeee;border-radius:14px;max-width:760px;width:100%;max-height:88vh;overflow:auto;box-shadow:0 24px 60px rgba(0,0,0,.3)}
  .pm-head{position:sticky;top:0;background:#fffeee;display:flex;justify-content:space-between;align-items:center;padding:16px 24px;border-bottom:1px solid var(--gray-100);font-weight:700}
  .pm-card .prose{padding:24px 32px}
</style>
</head><body>
<div class="admin-wrap">
  <aside class="admin-side">
    <div class="brand"><i class="fa-solid fa-tooth text-mint"></i> 올케어 관리자</div>
    ${raw(nav.map(([k, label, ico, url]) => `<a href="${url}" class="${active === k ? 'active' : ''}"><i class="fa-solid fa-${ico}"></i> ${label}</a>`).join(''))}
    <a href="/" style="margin-top:20px"><i class="fa-solid fa-house"></i> 사이트 보기</a>
    <form method="POST" action="/admin/logout" style="padding:0 24px;margin-top:8px"><button type="submit" style="color:rgba(255,255,255,.6);font-weight:600;display:flex;align-items:center;gap:12px"><i class="fa-solid fa-right-from-bracket"></i> 로그아웃</button></form>
  </aside>
  <main class="admin-main">${content}</main>
</div>
<script src="/static/app.js?v=${APP_V}"></script>
<script>${raw(ADMIN_SHRINK_JS)}</script>
</body></html>`
}

// ── 로그인 ──
export function AdminLogin(error?: string) {
  return html`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>관리자 로그인</title><meta name="robots" content="noindex"><link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css"><link rel="stylesheet" href="/static/style.css?v=${STYLE_V}"></head>
<body style="background:var(--brand-deep);display:grid;place-items:center;min-height:100vh">
  <div class="form-card" style="width:90%;max-width:400px">
    <h1 style="font-size:1.4rem;text-align:center;margin-bottom:24px"><i class="fa-solid fa-lock text-mint"></i> 관리자 로그인</h1>
    ${error ? html`<div style="background:#fdeaea;color:#c0392b;padding:12px;border-radius:10px;margin-bottom:16px;font-size:14px;text-align:center">${error}</div>` : ''}
    <form method="POST" action="/admin/login">
      <div class="field"><label>비밀번호</label><input type="password" name="password" required autofocus></div>
      <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center">로그인</button>
    </form>
  </div>
</body></html>`
}

// ── 대시보드 ──
export function AdminDashboard(stats: {
  reservations: number; newReservations: number; weekReservations: number;
  cases: number; columns: number; members: number; notices: number; totalViews: number;
  recentReservations: any[]; topContent: { title: string; type: string; url: string; v: number }[];
}) {
  const e = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return adminShell('dashboard', '대시보드', html`
    <div class="admin-head"><h1>대시보드</h1><span style="color:var(--gray-600)">${new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long', timeZone: 'Asia/Seoul' })}</span></div>

    ${stats.newReservations > 0 ? html`<div class="admin-card" style="background:linear-gradient(135deg,#062741,#0a3a5c);color:#fffeee;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:16px">
      <div><i class="fa-solid fa-bell text-mint" style="margin-right:8px"></i><strong style="font-size:1.1rem">확인하지 않은 신규 예약 ${stats.newReservations}건</strong><p style="color:rgba(255,255,255,.7);font-size:13px;margin-top:4px">고객이 기다리고 있어요. 빠르게 연락드리면 전환율이 올라갑니다.</p></div>
      <a href="/admin/reservations" class="btn btn-sm" style="background:#b08d57;color:#fff">지금 확인 <i class="fa-solid fa-arrow-right"></i></a>
    </div>` : ''}

    <div class="stat-cards" style="grid-template-columns:repeat(5,1fr)">
      <div class="stat-box"><div class="n" data-count="${stats.newReservations}">${stats.newReservations}</div><div class="l">신규 예약</div></div>
      <div class="stat-box"><div class="n" data-count="${stats.weekReservations}">${stats.weekReservations}</div><div class="l">최근 7일 예약</div></div>
      <div class="stat-box"><div class="n" data-count="${stats.reservations}">${stats.reservations}</div><div class="l">전체 예약</div></div>
      <div class="stat-box"><div class="n" data-count="${stats.totalViews}">${stats.totalViews}</div><div class="l">콘텐츠 조회수</div></div>
      <div class="stat-box"><div class="n" data-count="${stats.members}">${stats.members}</div><div class="l">회원 수</div></div>
    </div>

    <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:24px;align-items:start">
      <div class="admin-card">
        <h2 style="font-size:1.2rem;margin-bottom:16px"><i class="fa-solid fa-calendar-check" style="color:var(--brand-accent)"></i> 최근 예약</h2>
        ${stats.recentReservations.length === 0
          ? html`<p style="color:var(--gray-600);font-size:14px;padding:20px 0;text-align:center">아직 접수된 예약이 없습니다.</p>`
          : html`<table><tbody>
            ${raw(stats.recentReservations.map(r => `<tr>
              <td style="white-space:nowrap"><span class="badge ${r.status === '신규' ? 'new' : 'done'}">${e(r.status)}</span></td>
              <td><strong>${e(r.name)}</strong> · ${e(r.treatment)}</td>
              <td style="color:var(--gray-600);font-size:13px">${e(r.phone)}</td>
              <td style="color:var(--gray-400);font-size:12px;white-space:nowrap">${new Date(r.createdAt).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric', timeZone: 'Asia/Seoul' })}</td>
            </tr>`).join(''))}
          </tbody></table>
          <div style="text-align:right;margin-top:12px"><a href="/admin/reservations" style="font-size:13px;color:var(--brand-accent);font-weight:600">전체 예약 보기 →</a></div>`}
      </div>

      <div class="admin-card">
        <h2 style="font-size:1.2rem;margin-bottom:16px"><i class="fa-solid fa-fire" style="color:var(--brand-accent)"></i> 인기 콘텐츠</h2>
        ${stats.topContent.length === 0 || stats.topContent.every(t => t.v === 0)
          ? html`<p style="color:var(--gray-600);font-size:14px;padding:20px 0;text-align:center">조회 데이터가 쌓이면 표시됩니다.</p>`
          : html`<ol style="list-style:none;padding:0;margin:0">
            ${raw(stats.topContent.filter(t => t.v > 0).map((t, i) => `<li style="display:flex;align-items:center;gap:12px;padding:10px 0;border-bottom:1px solid var(--gray-100)">
              <span style="font-weight:800;color:var(--brand-accent);width:20px">${i + 1}</span>
              <a href="${t.url}" style="flex:1;font-size:14px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${e(t.title)}</a>
              <span style="font-size:11px;color:var(--gray-400)">${e(t.type)}</span>
              <span style="font-size:13px;color:var(--gray-600);white-space:nowrap"><i class="fa-regular fa-eye" style="font-size:11px"></i> ${t.v}</span>
            </li>`).join(''))}
          </ol>`}
      </div>
    </div>

    <div class="admin-card">
      <h2 style="font-size:1.2rem;margin-bottom:16px">빠른 작업</h2>
      <div style="display:flex;gap:12px;flex-wrap:wrap">
        <a href="/admin/cases/new" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> 비포애프터 등록</a>
        <a href="/admin/columns/new" class="btn btn-outline btn-sm"><i class="fa-solid fa-pen"></i> 칼럼 작성</a>
        <a href="/admin/column-categories" class="btn btn-outline btn-sm"><i class="fa-solid fa-tags"></i> 칼럼 카테고리</a>
        <a href="/admin/case-categories" class="btn btn-outline btn-sm"><i class="fa-solid fa-tags"></i> 비포애프터 카테고리</a>
        <a href="/admin/notices/new" class="btn btn-outline btn-sm"><i class="fa-solid fa-bullhorn"></i> 공지 작성</a>
        <a href="/admin/events/new" class="btn btn-outline btn-sm"><i class="fa-solid fa-gift"></i> 이벤트 작성</a>
        <a href="/admin/reservations" class="btn btn-outline btn-sm"><i class="fa-solid fa-calendar"></i> 예약 확인</a>
      </div>
      <p style="color:var(--gray-600);font-size:13px;margin-top:16px">콘텐츠 현황 · 칼럼 ${stats.columns}개 · 공지 ${stats.notices}개 · 진료사례 ${stats.cases}개</p>
    </div>

    <script>
      // 카운트업 애니메이션
      (function(){
        var nums=document.querySelectorAll('.stat-box .n[data-count]');
        nums.forEach(function(el){
          var target=parseInt(el.getAttribute('data-count'),10)||0;
          if(target===0){el.textContent='0';return;}
          var dur=900,start=null;
          function step(ts){if(!start)start=ts;var p=Math.min((ts-start)/dur,1);
            el.textContent=Math.floor((1-Math.pow(1-p,3))*target).toLocaleString();
            if(p<1)requestAnimationFrame(step);}
          requestAnimationFrame(step);
        });
      })();
    </script>
  `)
}

// ── 예약 관리 ──
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
// 예약 상태 (권민수 대표원장 요청 5단계 + 2026-11-04 내원·노쇼·취소 추가 → 내원율 집계)
export const RES_STATUSES = ['신규', '연락시도1', '연락시도2', '예약확정', '내원', '노쇼', '취소', '종결'] as const
// 진행중(미종결) 상태 = 경과시간 카운트 대상
const RES_OPEN = new Set(['신규', '연락시도1', '연락시도2'])
function resStatusClass(s: string) {
  if (s === '신규') return 'new'
  if (s === '예약확정') return 'confirm'
  if (s === '내원') return 'visited'
  if (s === '노쇼') return 'noshow'
  if (s === '취소' || s === '종결') return 'done'
  return 'trying' // 연락시도1/2
}
// 희망일(YYYY-MM-DD 또는 YYYY.MM.DD 등)을 YYYY-MM-DD로
function resDate(v: any): string {
  const m = String(v || '').match(/(\d{4})\D?(\d{1,2})\D?(\d{1,2})/)
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : ''
}

export function AdminReservations(items: any[]) {
  const today = kstToday()
  const cnt = (s: string) => items.filter(r => (r.status || '신규') === s).length
  const openCount = items.filter(r => RES_OPEN.has(r.status || '신규')).length
  // 희망일이 지났는데 아직 결과(내원·노쇼·취소·종결)가 기록되지 않은 예약
  const isOverdue = (r: any) => { const st = r.status || '신규'; const d = resDate(r.date); return !!d && d < today && (RES_OPEN.has(st) || st === '예약확정') }
  const overdue = items.filter(isOverdue).length
  const visited = cnt('내원'), noshow = cnt('노쇼'), canceled = cnt('취소')
  const closedN = visited + noshow + canceled
  const visitRate = closedN ? Math.round((visited / closedN) * 100) : null
  return adminShell('reservations', '예약 관리', html`
    <style>
      .badge.visited{background:#e3f4ea;color:#1f7a4d}.badge.noshow{background:#fde2e1;color:#c0392b}
      .res-overdue{display:inline-block;margin-top:4px;padding:2px 8px;font-size:11px;font-weight:700;border-radius:999px;background:#fde2e1;color:#c0392b}
      .res-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:14px 20px;border-bottom:1px solid var(--gray-100)}
      .res-tools input{font-size:13px;padding:7px 10px;border:1px solid var(--gray-100);border-radius:6px;font-family:inherit}
      .res-sum{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin-bottom:18px}
      .res-sum div{background:#fffeee;border:1px solid var(--gray-100);border-radius:12px;padding:14px 16px}
      .res-sum b{display:block;font-size:1.5rem;color:var(--brand)}.res-sum span{font-size:12.5px;color:var(--gray-600)}
      @media(max-width:768px){.res-sum{grid-template-columns:1fr 1fr}}
    </style>
    <div class="admin-head"><h1>예약 관리</h1><span style="color:var(--gray-600)">진행중 ${openCount}건 · 확인 필요 ${overdue}건 · 전체 ${items.length}건</span></div>
    <div class="res-sum">
      <div><b>${openCount}</b><span>진행중 (신규·연락시도)</span></div>
      <div><b style="${overdue ? 'color:#c0392b' : ''}">${overdue}</b><span>희망일 지남 · 결과 미기록</span></div>
      <div><b>${visited}</b><span>내원 · 노쇼 ${noshow} · 취소 ${canceled}</span></div>
      <div><b>${visitRate === null ? '—' : visitRate + '%'}</b><span>내원율 (내원 ÷ 내원·노쇼·취소)</span></div>
    </div>
    ${items.length === 0 ? html`<div class="admin-card"><p style="color:var(--gray-600);text-align:center;padding:40px">접수된 예약이 없습니다.</p></div>` : html`
    <div class="admin-card" style="padding:0;overflow:hidden">
      <div style="display:flex;gap:6px;padding:14px 20px;border-bottom:1px solid var(--gray-100);flex-wrap:wrap">
        <button type="button" class="btn-sm btn-outline res-filter active" data-f="all">전체 (${items.length})</button>
        <button type="button" class="btn-sm btn-outline res-filter" data-f="overdue" style="${overdue ? 'color:#c0392b;border-color:#e8b4b0' : ''}">확인 필요 (${overdue})</button>
        ${raw(RES_STATUSES.map(s => `<button type="button" class="btn-sm btn-outline res-filter" data-f="${s}">${s} (${cnt(s)})</button>`).join(''))}
      </div>
      <div class="res-tools">
        <input type="search" id="resQ" placeholder="이름·연락처 검색" style="min-width:200px">
        <span style="font-size:13px;color:var(--gray-600)">접수일</span>
        <input type="date" id="resFrom"> <span style="color:var(--gray-400)">~</span> <input type="date" id="resTo">
        <button type="button" class="btn-sm btn-outline" data-range="7">최근 7일</button>
        <button type="button" class="btn-sm btn-outline" data-range="30">30일</button>
        <button type="button" class="btn-sm btn-outline" data-range="90">90일</button>
        <button type="button" class="btn-sm" id="resReset" style="color:var(--gray-600)">초기화</button>
        <span id="resShown" style="margin-left:auto;font-size:13px;color:var(--gray-600)"></span>
      </div>
      <div style="overflow-x:auto"><table><thead><tr><th>접수 / 경과</th><th>이름·연락처</th><th>진료·희망</th><th>문의내용</th><th>상태·담당·메모</th></tr></thead><tbody>
      ${raw(items.map(r => {
        const status = r.status || '신규'
        const d = new Date(r.createdAt)
        const phoneDigits = String(r.phone || '').replace(/[^0-9]/g, '')
        const msg = esc(r.message)
        const isOpen = RES_OPEN.has(status)
        const od = isOverdue(r)
        // 경과시간 배지 (진행중일 때만): 60분 초과 노랑, 4시간 초과 빨강
        const mins = Math.floor((Date.now() - (r.createdAt || Date.now())) / 60000)
        const elapsedTxt = mins < 60 ? `${mins}분 전` : mins < 1440 ? `${Math.floor(mins / 60)}시간 ${mins % 60}분 전` : `${Math.floor(mins / 1440)}일 전`
        const level = !isOpen ? '' : mins > 240 ? 'red' : mins > 60 ? 'yellow' : ''
        const elapsedBadge = isOpen
          ? `<span class="elapsed ${level}">${level === 'red' ? '<i class="fa-solid fa-triangle-exclamation"></i> ' : level === 'yellow' ? '<i class="fa-solid fa-clock"></i> ' : ''}${elapsedTxt}</span>`
          : `<span style="color:var(--gray-400);font-size:12px">${elapsedTxt}</span>`
        const statusOpts = RES_STATUSES.map(s => `<option value="${s}"${s === status ? ' selected' : ''}>${s}</option>`).join('')
        const created = new Date((r.createdAt || 0) + 9 * 3600000).toISOString().slice(0, 10)
        const src = r.source ? `<br><span style="color:var(--gray-400);font-size:11px">유입: ${esc(r.source)}</span>` : ''
        return `<tr data-status="${esc(status)}" data-overdue="${od ? '1' : ''}" data-created="${created}" data-q="${esc(String(r.name || '') + ' ' + phoneDigits + ' ' + String(r.phone || ''))}">
        <td style="white-space:nowrap">${d.toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}<br><span style="color:var(--gray-400);font-size:12px">${d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Seoul' })}</span><br>${elapsedBadge}</td>
        <td><strong>${esc(r.name)}</strong>${r.email ? `<br><span style="color:var(--gray-400);font-size:12px">${esc(r.email)}</span>` : ''}<br><a href="tel:${phoneDigits}" style="color:var(--brand-accent);font-weight:600"><i class="fa-solid fa-phone" style="font-size:11px"></i> ${esc(r.phone)}</a>${src}</td>
        <td style="white-space:nowrap">${esc(r.treatment)}<br><span style="color:var(--gray-400);font-size:12px">${esc(r.date) || '희망일 무관'} ${esc(r.timeslot) || ''}</span>${od ? '<br><span class="res-overdue"><i class="fa-solid fa-calendar-xmark"></i> 희망일 지남</span>' : ''}</td>
        <td style="max-width:220px">${msg ? `<span title="${msg}" style="display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;font-size:13px;color:var(--gray-600)">${msg}</span>` : '<span style="color:var(--gray-400)">-</span>'}</td>
        <td style="min-width:230px">
          <form method="POST" action="/admin/reservations/${r.id}/note">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px"><span class="badge ${resStatusClass(status)}">${esc(status)}</span>
              <select name="status" class="res-mini">${statusOpts}</select></div>
            <input name="assignee" class="res-mini" style="width:100%;margin-bottom:6px" placeholder="담당자" value="${esc(r.assignee) || ''}">
            <textarea name="memo" class="res-mini" style="width:100%;min-height:44px;margin-bottom:6px" placeholder="처리 메모">${esc(r.memo) || ''}</textarea>
            <button class="btn-sm btn-primary" style="width:100%"><i class="fa-solid fa-floppy-disk" style="font-size:11px"></i> 저장</button>
          </form>
          <form method="POST" action="/admin/reservations/${r.id}/delete" onsubmit="return confirm('이 예약을 삭제하시겠습니까?')" style="margin-top:4px"><button class="btn-sm" style="color:#c0392b;width:100%">삭제</button></form>
        </td></tr>`
      }).join(''))}
      </tbody></table></div>
      <p id="resNone" hidden style="text-align:center;color:var(--gray-600);padding:30px">조건에 맞는 예약이 없습니다.</p>
    </div>
    <script>
      (function(){
        var btns=document.querySelectorAll('.res-filter');
        var rows=document.querySelectorAll('tbody tr[data-status]');
        var q=document.getElementById('resQ'),from=document.getElementById('resFrom'),to=document.getElementById('resTo'),shown=document.getElementById('resShown'),none=document.getElementById('resNone');
        var f='all';
        function apply(){
          var term=(q.value||'').trim().toLowerCase(), digits=term.replace(/[^0-9]/g,''), a=from.value, b=to.value, n=0;
          rows.forEach(function(r){
            var st=r.getAttribute('data-status'), ok=f==='all'||(f==='overdue'?r.getAttribute('data-overdue')==='1':st===f);
            var c=r.getAttribute('data-created');
            if(ok&&a&&c<a) ok=false; if(ok&&b&&c>b) ok=false;
            if(ok&&term){ var hay=(r.getAttribute('data-q')||'').toLowerCase(); ok=hay.indexOf(term)>=0||(digits.length>=3&&hay.indexOf(digits)>=0); }
            r.style.display=ok?'':'none'; if(ok) n++;
          });
          shown.textContent=n+'건 표시'; none.hidden=n!==0;
        }
        btns.forEach(function(x){x.addEventListener('click',function(){
          btns.forEach(function(y){y.classList.remove('active')});x.classList.add('active');
          f=x.getAttribute('data-f'); apply();
        })});
        q.addEventListener('input',apply); from.addEventListener('change',apply); to.addEventListener('change',apply);
        function ymd(d){return new Date(d.getTime()+9*3600000).toISOString().slice(0,10);}
        document.querySelectorAll('[data-range]').forEach(function(x){x.addEventListener('click',function(){
          var days=parseInt(x.getAttribute('data-range'),10), now=new Date();
          from.value=ymd(new Date(now.getTime()-(days-1)*86400000)); to.value=ymd(now); apply();
        })});
        document.getElementById('resReset').addEventListener('click',function(){q.value='';from.value='';to.value='';apply();});
        apply();
      })();
    </script>`}
  `)
}

// ── 회원 관리 ──
export function AdminMembers(users: any[]) {
  return adminShell('members', '회원 관리', html`
    <div class="admin-head"><h1>회원 관리</h1><span style="color:var(--gray-600)">총 ${users.length}명</span></div>
    <div class="admin-card">
      ${users.length === 0 ? html`<p style="color:var(--gray-600);text-align:center;padding:40px">가입한 회원이 없습니다.</p>` : html`
      <table><thead><tr><th>가입일</th><th>이름</th><th>이메일</th><th>전화</th><th>가입경로</th><th>마케팅</th></tr></thead><tbody>
      ${raw(users.map(u => `<tr>
        <td>${new Date(u.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}</td>
        <td><strong>${u.name}</strong></td><td>${u.email}</td><td>${u.phone || '-'}</td>
        <td><span class="badge done">${({ google: '구글', kakao: '카카오', naver: '네이버' } as Record<string, string>)[u.provider] || '이메일'}</span></td>
        <td>${u.marketing ? '동의' : '-'}</td></tr>`).join(''))}
      </tbody></table>`}
    </div>
  `)
}

// ── 비포애프터 관리 ──
export function AdminCases(items: any[], views: Record<string, number> = {}, cats: CaseCategory[] = defaultCaseCategories()) {
  return adminShell('cases', '비포애프터', html`
    <div class="admin-head"><h1>비포애프터</h1><div style="display:flex;gap:8px"><a href="/admin/case-categories" class="btn btn-outline btn-sm"><i class="fa-solid fa-tags"></i> 카테고리 관리</a><a href="/admin/cases/new" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> 새 사례</a></div></div>
    <div class="admin-card">
      ${items.length === 0 ? html`<p style="color:var(--gray-600);text-align:center;padding:40px">등록된 사례가 없습니다.</p>` : html`
      <p style="font-size:13px;color:var(--gray-600);margin-bottom:10px">전체 ${items.length}건 · 공개 ${items.filter(x => isLive(x)).length}건</p>
      <table><thead><tr><th>등록일</th><th>제목</th><th>진료</th><th>나이/성별</th><th>담당</th><th>조회수</th><th>상태</th><th>관리</th></tr></thead><tbody>
      ${raw(items.map(c => `<tr>
        <td>${new Date(c.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}</td>
        <td><strong>${c.title}</strong></td><td>${esc(caseCategoryName(c.category, cats))}</td>
        <td>${c.ageGroup || '-'} ${c.gender || ''}</td><td>${DOCTORS.find(d=>d.slug===c.doctor)?.name||'-'}</td>
        <td><i class="fa-regular fa-eye" style="color:var(--gray-600);font-size:12px"></i> ${views[c.id] || 0}</td>
        <td>${pubBadge(c)}</td>
        <td style="white-space:nowrap"><a href="/admin/cases/${c.id}/edit" class="btn-sm" style="color:var(--gold-600);text-decoration:none">수정</a> <form method="POST" action="/admin/cases/${c.id}/delete" style="display:inline" onsubmit="return confirm('삭제하시겠습니까?')"><button class="btn-sm" style="color:#c0392b">삭제</button></form></td></tr>`).join(''))}
      </tbody></table>`}
    </div>
  `)
}

// ── 비포애프터 등록/수정 폼 (item 있으면 수정 모드) ──
export function AdminCaseForm(item?: any, cats: CaseCategory[] = defaultCaseCategories()) {
  const edit = !!item
  const it = item || {}
  const sel = (v: string, cur: any) => (String(cur || '') === v ? ' selected' : '')
  // 기존 사례의 category가 목록에 없는 slug라면 선택지에 그대로 남겨 값이 유실되지 않게 한다 (칼럼 폼과 같은 방식)
  const catOptions: CaseCategory[] = (it.category && !cats.some(x => x.slug === it.category))
    ? [...cats, { slug: it.category, name: `${caseCategoryName(it.category, cats)} (목록에 없음)` }]
    : cats
  // 사진 필드: 수정 시 기존 파일 유무 안내 + 미리보기
  const photoField = (name: string, label: string) => {
    const has = !!it[name]
    return `<div class="field">
      <label>${label}${has ? ' <span style="color:var(--gold-600);font-size:12px;font-weight:600">· 등록됨</span>' : ''}</label>
      ${has ? `<div style="margin-bottom:8px"><img src="/admin/case-media/${it.id}/${name}" alt="${label}" style="max-width:140px;border-radius:6px;border:1px solid var(--gray-100)"></div>` : ''}
      <input type="file" name="${name}" accept="image/*">
      ${edit && has ? `<p style="font-size:12px;color:var(--gray-600);margin-top:4px">새 파일을 고르면 교체되고, 비워두면 기존 사진이 유지됩니다.</p>` : ''}
    </div>`
  }
  return adminShell('cases', edit ? '비포애프터 수정' : '비포애프터 등록', html`
    <div class="admin-head"><h1>${edit ? '비포애프터 수정' : '비포애프터 등록'}</h1></div>
    <div class="admin-card">
      <form method="POST" action="${edit ? `/admin/cases/${it.id}/edit` : '/admin/cases/new'}" enctype="multipart/form-data">
        <div class="grid-2" style="gap:18px;align-items:start">
          <div class="field"><label>제목 <span class="req">*</span></label><input name="title" required placeholder="예: 다수 치아 상실 임플란트 케이스" value="${raw(String(it.title || '').replace(/"/g, '&quot;'))}"></div>
          <div class="field"><label>진료 카테고리 <span class="req">*</span> <a href="/admin/case-categories" style="font-weight:500;color:var(--gray-400);font-size:12px;margin-left:6px"><i class="fa-solid fa-tags"></i> 카테고리 관리</a></label><select name="category" required><option value="">선택</option>${raw(catOptions.map(t => `<option value="${esc(t.slug)}"${sel(t.slug, it.category)}>${esc(t.name)}</option>`).join(''))}</select></div>
        </div>
        <div class="field"><label>케이스 설명</label><textarea name="description" placeholder="치료 내용을 간단히 적어주세요.">${it.description || ''}</textarea></div>
        <div class="grid-2" style="gap:18px;align-items:start">
          <div class="field"><label>환자 나이대</label><select name="ageGroup"><option value="">선택</option>${raw(['10대','20대','30대','40대','50대','60대','70대 이상'].map(a => `<option${sel(a, it.ageGroup)}>${a}</option>`).join(''))}</select></div>
          <div class="field"><label>성별</label><select name="gender"><option value="">선택</option><option${sel('남성', it.gender)}>남성</option><option${sel('여성', it.gender)}>여성</option></select></div>
        </div>
        <div class="grid-2" style="gap:18px;align-items:start">
          <div class="field"><label>담당 원장</label><select name="doctor"><option value="">선택</option>${raw(DOCTORS.map(d => `<option value="${d.slug}"${sel(d.slug, it.doctor)}>${d.name} ${d.role}</option>`).join(''))}</select></div>
          <div class="field"><label>치료 기간</label><input name="period" placeholder="예: 약 6개월" value="${raw(String(it.period || '').replace(/"/g, '&quot;'))}"></div>
        </div>
        <div class="field autocomplete-wrap"><label>지역 카테고리</label><input id="regionInput" name="region" autocomplete="off" placeholder="예: 안산 입력 → 안산시" value="${raw(String(it.region || '').replace(/"/g, '&quot;'))}"><div class="autocomplete-list" id="regionList" style="display:none"></div></div>
        <hr style="border:none;border-top:1px solid var(--gray-100);margin:24px 0">
        <p style="font-weight:700;margin-bottom:14px">사진 업로드 (업로드한 사진만 표시됩니다)</p>
        <div class="grid-2" style="gap:18px;align-items:start">
          ${raw(photoField('panoBefore', '파노라마 — 치료 전'))}
          ${raw(photoField('panoAfter', '파노라마 — 치료 후'))}
          ${raw(photoField('intraBefore', '구내포토 — 치료 전'))}
          ${raw(photoField('intraAfter', '구내포토 — 치료 후'))}
        </div>
        ${raw(pubBlock(it, '환자 사진이 들어가는 글이라, 동의·가림 처리를 확인하기 전에는 <strong>임시저장</strong> 또는 <strong>비공개</strong>로 두세요.'))}
        <button type="submit" class="btn btn-primary" style="margin-top:14px"><i class="fa-solid fa-floppy-disk"></i> ${edit ? '수정 저장' : '저장'}</button>
        <a href="/admin/cases" class="btn btn-outline" style="margin-left:8px">취소</a>
      </form>
    </div>
    <script>document.addEventListener('DOMContentLoaded',function(){if(window.initRegionAutocomplete)window.initRegionAutocomplete('regionInput','regionList');});</script>
  `)
}

// ── 칼럼 관리 ──
export function AdminColumns(items: any[], views: Record<string, number> = {}, cats: ColumnCategory[] = COLUMN_CATEGORIES) {
  return adminShell('columns', '원장 칼럼', html`
    <div class="admin-head"><h1>원장 칼럼</h1><div style="display:flex;gap:8px"><a href="/admin/column-categories" class="btn btn-outline btn-sm"><i class="fa-solid fa-tags"></i> 카테고리 관리</a><a href="/admin/columns/new" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> 새 칼럼</a></div></div>
    <div class="admin-card">
      <table><thead><tr><th>작성일</th><th>제목</th><th>진료</th><th>작성자</th><th>조회수</th><th>상태</th><th>관리</th></tr></thead><tbody>
      ${raw(items.map(c => `<tr>
        <td>${new Date(c.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}</td>
        <td><strong>${c.title}</strong></td><td>${columnCategoryName(c.category, cats)}</td>
        <td>${DOCTORS.find(d=>d.slug===c.author)?.name||'-'}</td>
        <td><i class="fa-regular fa-eye" style="color:var(--gray-600);font-size:12px"></i> ${views[c.id] || 0}</td>
        <td>${pubBadge(c)}</td>
        <td><a href="/admin/columns/${c.id}/edit" class="btn-sm btn-outline">수정</a> <form method="POST" action="/admin/columns/${c.id}/delete" style="display:inline" onsubmit="return confirm('삭제?')"><button class="btn-sm" style="color:#c0392b">삭제</button></form></td></tr>`).join(''))}
      </tbody></table>
    </div>
  `)
}

// ── 칼럼 작성/수정 폼 ──
export function AdminColumnForm(col?: any, allColumns: any[] = [], cats: ColumnCategory[] = COLUMN_CATEGORIES) {
  const c = col || {}
  // 기존 칼럼의 category가 목록에서 삭제된 slug라면 선택지에 그대로 남겨 값이 유실되지 않게 한다
  const catOptions: ColumnCategory[] = (c.category && !cats.some(x => x.slug === c.category))
    ? [...cats, { slug: c.category, name: `${columnCategoryName(c.category, cats)} (목록에 없음)` }]
    : cats
  const esc = (s: any) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  const keywordsStr = Array.isArray(c.keywords) ? c.keywords.join(', ') : (c.keywords || '')
  // §S20②: '함께 보면 좋은 글' 수동 지정 후보 (자기 자신 제외, 발행된 글만)
  const relCandidates = allColumns.filter((x: any) => x.published && x.id !== c.id)
  const relSelected: string[] = Array.isArray(c.relatedSlugs) ? c.relatedSlugs : []
  const faqsJson = JSON.stringify(c.faqs || [])
  const defaultBody = '<p>여기에 본문을 작성하세요. 상단 툴바로 제목·굵게·인용·목록 등을 적용하고, 사진은 본문으로 끌어다 놓으면 커서 위치에 바로 삽입됩니다.</p>'
  return adminShell('columns', col ? '칼럼 수정' : '칼럼 작성', html`
    <div class="admin-head">
      <h1>${col ? '칼럼 수정' : '칼럼 작성'}</h1>
      <div style="display:flex;gap:8px">
        <button type="button" id="previewBtn" class="btn btn-outline btn-sm"><i class="fa-regular fa-eye"></i> 미리보기</button>
        <button type="submit" form="columnForm" class="btn btn-primary btn-sm"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
      </div>
    </div>

    <form method="POST" id="columnForm" action="${col ? `/admin/columns/${c.id}/edit` : '/admin/columns/new'}">
      <input type="hidden" name="body" id="bodyHidden">
      <input type="hidden" name="faqs" id="faqsHidden" value="${raw(esc(faqsJson))}">

      <div class="editor-layout">
        <!-- ───────── 좌: 메인 에디터 ───────── -->
        <div class="editor-main">
          <div class="admin-card" style="padding:0;overflow:visible">
            <input name="title" required value="${raw(esc(c.title))}" placeholder="칼럼 제목을 입력하세요"
              style="width:100%;border:none;padding:24px 26px 8px;font-family:'Nanum Myeongjo',serif;font-size:1.7rem;font-weight:800;background:transparent;outline:none">

            <!-- 리치 에디터 툴바 -->
            <div class="rte-toolbar" id="rteToolbar">
              <span class="rte-group">
                <button type="button" data-cmd="formatBlock" data-val="h2" title="대제목(H2)"><b>H2</b></button>
                <button type="button" data-cmd="formatBlock" data-val="h3" title="중제목(H3)"><b>H3</b></button>
                <button type="button" data-cmd="formatBlock" data-val="p" title="본문">¶</button>
              </span>
              <span class="rte-sep"></span>
              <span class="rte-group">
                <button type="button" data-cmd="bold" title="굵게"><b>B</b></button>
                <button type="button" data-cmd="italic" title="기울임"><i>I</i></button>
                <button type="button" data-cmd="underline" title="밑줄"><u>U</u></button>
              </span>
              <span class="rte-sep"></span>
              <span class="rte-group">
                <button type="button" data-cmd="insertUnorderedList" title="글머리 목록"><i class="fa-solid fa-list-ul"></i></button>
                <button type="button" data-cmd="insertOrderedList" title="번호 목록"><i class="fa-solid fa-list-ol"></i></button>
                <button type="button" data-cmd="formatBlock" data-val="blockquote" title="인용"><i class="fa-solid fa-quote-right"></i></button>
                <button type="button" data-act="answerbox" title="핵심 답변 박스 (AEO)"><i class="fa-solid fa-square-check"></i></button>
                <button type="button" data-act="hr" title="구분선"><i class="fa-solid fa-minus"></i></button>
              </span>
              <span class="rte-sep"></span>
              <span class="rte-group">
                <button type="button" data-act="link" title="링크"><i class="fa-solid fa-link"></i></button>
                <button type="button" data-act="image" title="사진 삽입"><i class="fa-solid fa-image"></i></button>
                <button type="button" data-cmd="removeFormat" title="서식 지우기"><i class="fa-solid fa-eraser"></i></button>
              </span>
              <span class="rte-spacer"></span>
              <span class="rte-count" id="rteCount">0자</span>
            </div>

            <!-- 본문 편집 영역 (contenteditable) -->
            <div id="rteEditor" class="rte-editor prose" contenteditable="true" data-placeholder="본문을 작성하세요...">${raw(c.body || defaultBody)}</div>

            <input type="file" id="imgPicker" accept="image/*" multiple style="display:none">
            <div class="rte-statusbar"><span id="upStatus"><i class="fa-solid fa-arrow-pointer"></i> 사진을 본문으로 끌어다 놓거나, 복사한 이미지를 붙여넣기(Ctrl+V) 하면 커서 위치에 삽입됩니다.</span></div>
          </div>

          <!-- FAQ 블록 (FAQPage 스키마 → 구글 리치결과) -->
          <div class="admin-card" style="margin-top:18px">
            <h3 style="margin:0 0 6px;font-size:1.05rem"><i class="fa-solid fa-circle-question" style="color:var(--gold,#b08d57)"></i> 자주 묻는 질문 (FAQ)</h3>
            <p style="margin:0 0 14px;font-size:13px;color:var(--gray-600,#777)">여기 적은 Q&A는 본문 하단에 노출되고, 구글에 <strong>FAQ 리치결과</strong>로 노출되도록 자동으로 구조화 데이터가 생성됩니다. (SEO 강력 추천)</p>
            <div id="faqList"></div>
            <button type="button" id="addFaq" class="btn btn-outline btn-sm" style="margin-top:6px"><i class="fa-solid fa-plus"></i> 질문 추가</button>
          </div>
        </div>

        <!-- ───────── 우: SEO / 발행 사이드바 ───────── -->
        <aside class="editor-side">
          <div class="admin-card seo-card">
            <h3 style="margin:0 0 14px;font-size:1.05rem;display:flex;align-items:center;gap:8px">
              <i class="fa-solid fa-magnifying-glass-chart" style="color:var(--gold,#b08d57)"></i> SEO 최적화
              <span id="seoScore" class="seo-score">0</span>
            </h3>

            <!-- 구글 검색결과 미리보기 -->
            <div class="serp-preview">
              <div class="serp-url">allcaredc.kr › column › <span id="serpSlug">slug</span></div>
              <div class="serp-title" id="serpTitle">제목 미리보기</div>
              <div class="serp-desc" id="serpDesc">메타 설명이 여기에 표시됩니다.</div>
            </div>

            <div class="field"><label>슬러그 (URL) <span style="font-weight:400;opacity:.6">— 영문 권장</span></label>
              <input name="slug" id="slugInput" value="${raw(esc(c.slug))}" placeholder="비우면 제목으로 자동 생성"></div>

            <div class="field"><label>요약 (목록 노출) <span class="req">*</span></label>
              <input name="excerpt" id="excerptInput" required value="${raw(esc(c.excerpt))}" placeholder="목록·검색결과에 보일 한 줄 요약"></div>

            <div class="field"><label>메타 타이틀 <span id="mtCount" class="ch-count">0</span></label>
              <input name="metaTitle" id="metaTitle" value="${raw(esc(c.metaTitle))}" placeholder="(비우면 제목 사용) 30~60자 권장"></div>

            <div class="field"><label>메타 설명 <span id="mdCount" class="ch-count">0</span></label>
              <textarea name="metaDesc" id="metaDesc" style="min-height:74px" placeholder="(비우면 요약 사용) 검색결과에 노출되는 설명. 70~155자 권장">${raw(esc(c.metaDesc))}</textarea></div>

            <div class="field"><label>키워드 <span style="font-weight:400;opacity:.6">— 쉼표로 구분</span></label>
              <input name="keywords" id="keywords" value="${raw(esc(keywordsStr))}" placeholder="예: 임플란트, 골이식, 약수역 치과"></div>

            <div class="seo-checklist" id="seoChecklist"></div>
          </div>

          <div class="admin-card">
            <h3 style="margin:0 0 14px;font-size:1.05rem"><i class="fa-solid fa-gear" style="color:var(--gold,#b08d57)"></i> 발행 설정</h3>
            <div class="field"><label>진료 카테고리 <span class="req">*</span> <a href="/admin/column-categories" style="font-weight:500;color:var(--gray-400);font-size:12px;margin-left:6px"><i class="fa-solid fa-tags"></i> 카테고리 관리</a></label>
              <select name="category" required>${raw(catOptions.map(t => `<option value="${esc(t.slug)}" ${c.category === t.slug ? 'selected' : ''}>${esc(t.name)}</option>`).join(''))}</select></div>
            <div class="field"><label>작성자(원장) <span class="req">*</span></label>
              <select name="author" required>${raw(DOCTORS.map(d => `<option value="${d.slug}" ${c.author === d.slug ? 'selected' : ''}>${d.name} ${d.role}</option>`).join(''))}</select></div>
            <div class="field"><label>대표(썸네일) 이미지 <span style="font-weight:500;color:var(--gray-400);font-size:12px">권장 1200×630px (카드·카톡·SNS 공유 공통)</span></label>
              <div style="display:flex;gap:8px;align-items:center">
                <input name="thumbnail" id="thumbInput" value="${raw(esc(c.thumbnail))}" placeholder="URL 또는 업로드" style="flex:1">
                <label class="btn btn-outline btn-sm" style="cursor:pointer;margin:0;white-space:nowrap"><i class="fa-solid fa-upload"></i>
                  <input type="file" id="thumbPicker" accept="image/*" style="display:none"></label>
              </div>
              <div id="thumbPreview" style="margin-top:8px">${c.thumbnail ? `<img src="${esc(c.thumbnail)}" alt="" style="width:100%;aspect-ratio:1200/630;object-fit:cover;border-radius:8px;border:1px solid var(--line)">` : ''}</div>
            </div>
            <div class="field"><label>대표 이미지 대체텍스트(alt)</label>
              <input name="thumbnailAlt" value="${raw(esc(c.thumbnailAlt))}" placeholder="이미지 설명 (SEO·접근성)"></div>
            <div class="field"><label>함께 보면 좋은 글 <span style="font-weight:500;color:var(--gray-400);font-size:12px">미선택 시 같은 카테고리 최신순 자동 (최대 3개)</span></label>
              ${relCandidates.length ? html`
                <div style="max-height:180px;overflow-y:auto;border:1px solid var(--line);border-radius:8px;padding:10px 12px">
                  ${raw(relCandidates.map((x: any) => `
                    <label class="checkbox-row" style="display:flex;gap:8px;align-items:flex-start;margin-bottom:8px;font-size:13px;cursor:pointer">
                      <input type="checkbox" name="relatedSlugs" value="${esc(x.slug)}" ${relSelected.includes(x.slug) ? 'checked' : ''} style="margin-top:3px">
                      <span>${esc(x.title)} <span style="color:var(--gray-400)">· ${columnCategoryName(x.category, cats)}</span></span>
                    </label>`).join(''))}
                </div>
              ` : html`<p style="font-size:13px;color:var(--gray-400)">다른 발행 칼럼이 생기면 여기서 직접 선택할 수 있습니다.</p>`}
            </div>
            <div class="field"><label class="checkbox-row"><input type="checkbox" name="published" ${c.published !== false ? 'checked' : ''}> <span>게시 <span style="font-size:12px;color:var(--gray-600)">(체크 해제 = 임시저장)</span></span></label></div>
            <div class="field"><label style="font-size:13px">예약 발행 일시 <span style="font-weight:400;color:var(--gray-400);font-size:12px">비우면 저장 즉시 공개</span></label>
              <input type="datetime-local" name="publishAt" value="${raw(msToKstInput(c.publishAt))}">
              <p style="font-size:12px;color:var(--gray-600);margin-top:4px">'게시'에 체크하고 날짜·시간을 넣으면 그 시각에 자동으로 홈페이지에 올라갑니다.</p></div>
            <button type="submit" class="btn btn-primary" style="width:100%;justify-content:center"><i class="fa-solid fa-floppy-disk"></i> 저장하기</button>
            <a href="/admin/columns" class="btn btn-outline btn-sm" style="width:100%;justify-content:center;margin-top:8px">취소</a>
          </div>
        </aside>
      </div>
    </form>

    <!-- 미리보기 모달 -->
    <div id="previewModal" class="preview-modal" hidden>
      <div class="pm-backdrop"></div>
      <div class="pm-card">
        <div class="pm-head"><span>미리보기</span><button type="button" id="pmClose" class="btn-sm"><i class="fa-solid fa-xmark"></i> 닫기</button></div>
        <article class="prose" id="pmBody"></article>
      </div>
    </div>

    ${raw(columnEditorScript(faqsJson))}
  `)
}

// 에디터 클라이언트 스크립트 (별도 함수로 분리해 가독성 확보)
function columnEditorScript(faqsJson: string): string {
  return `<script>
(function(){
  var ed = document.getElementById('rteEditor');
  var hidden = document.getElementById('bodyHidden');
  var form = document.getElementById('columnForm');
  var status = document.getElementById('upStatus');
  var picker = document.getElementById('imgPicker');
  var count = document.getElementById('rteCount');
  if (!ed || !form) return;

  // ── 본문 → hidden 동기화 (저장 직전) ──
  function syncBody(){ hidden.value = ed.innerHTML; }
  function updateCount(){ var t = (ed.innerText||'').replace(/\\s+/g,' ').trim(); if(count) count.textContent = t.length + '자'; scoreSeo(); }
  ed.addEventListener('input', updateCount);

  // ── 툴바 명령 ──
  document.getElementById('rteToolbar').addEventListener('click', function(e){
    var btn = e.target.closest('button'); if(!btn) return;
    e.preventDefault(); ed.focus();
    var cmd = btn.getAttribute('data-cmd'), val = btn.getAttribute('data-val'), act = btn.getAttribute('data-act');
    if (cmd === 'formatBlock') { document.execCommand('formatBlock', false, val); }
    else if (cmd) { document.execCommand(cmd, false, null); }
    else if (act === 'answerbox') { document.execCommand('insertHTML', false, '<div class="answer-box">핵심 답변을 입력하세요.</div><p><br></p>'); }
    else if (act === 'hr') { document.execCommand('insertHTML', false, '<hr><p><br></p>'); }
    else if (act === 'link') { var u = prompt('링크 URL을 입력하세요 (예: /treatments/implant)', 'https://'); if(u) document.execCommand('createLink', false, u); }
    else if (act === 'image') { picker.click(); }
    setTimeout(updateCount, 0);
  });

  // ── 이미지 업로드 → 인라인 삽입 ──
  function insertImagesHtml(urls){
    var tags = (urls||[]).map(function(u){
      return '<figure class="column-figure"><img src="'+u+'" alt="이미지 설명을 입력하세요" loading="lazy"><figcaption>사진 설명 (선택)</figcaption></figure><p><br></p>';
    }).join('');
    ed.focus();
    document.execCommand('insertHTML', false, tags);
    updateCount();
  }
  function shrinkImage(file, maxW){
    return new Promise(function(resolve){
      try {
        if (!/^image\\/(png|jpeg|webp|bmp)$/i.test(file.type) || !window.createImageBitmap || file.size < 20*1024) return resolve(file);
        createImageBitmap(file).then(function(bmp){
          var w = bmp.width, h = bmp.height, scale = Math.min(1, maxW / w);
          var cw = Math.round(w*scale), ch = Math.round(h*scale);
          var cv = document.createElement('canvas'); cv.width = cw; cv.height = ch;
          var ctx = cv.getContext('2d'); ctx.drawImage(bmp, 0, 0, cw, ch);
          // 2026-11-12 원장 요청 '칼럼 사진 용량': WebP(투명 유지)로 줄인다. 1200×800 PNG 2MB → 약 80KB.
          // (이전엔 반투명 픽셀이 하나라도 있으면 원본 PNG 를 그대로 올려 한 장 1~2MB 가 됐음)
          var base = (file.name || 'image').replace(/\\.[^.]+$/, '');
          function asFile(b, ext, type){ try { return new File([b], base + ext, { type: type }); } catch(e){ return null; } }
          function hasAlpha(){
            if (!/png|webp/i.test(file.type)) return false;
            var d = ctx.getImageData(0, 0, cw, ch).data, step = Math.max(4, Math.floor(d.length/4/40000)*4);
            for (var i = 3; i < d.length; i += step) { if (d[i] < 255) return true; }
            return false;
          }
          cv.toBlob(function(b){
            if (b && b.type === 'image/webp' && b.size < file.size) return resolve(asFile(b, '.webp', 'image/webp') || file);
            // WebP 저장을 못 하는 브라우저(일부 Safari): 투명이 없으면 JPG, 있으면 원본
            if (hasAlpha()) return resolve(file);
            cv.toBlob(function(j){
              if (!j || j.size >= file.size) return resolve(file);
              resolve(asFile(j, '.jpg', 'image/jpeg') || file);
            }, 'image/jpeg', 0.82);
          }, 'image/webp', 0.8);
        }).catch(function(){ resolve(file); });
      } catch(e){ resolve(file); }
    });
  }
  function upload(files, target){
    var imgs = Array.prototype.filter.call(files, function(f){ return f && f.type && f.type.indexOf('image/')===0; });
    if (!imgs.length) return;
    if(status) status.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 사진 용량 줄이는 중... ('+imgs.length+'장)';
    // 업로드 전 브라우저에서 축소: 썸네일 가로 1200px·본문 1600px JPG(품질 0.82). 투명 배경 PNG·GIF·실패 시 원본 그대로
    Promise.all(imgs.map(function(f){ return shrinkImage(f, target === 'thumb' ? 1200 : 1600); }))
    .then(function(list){
    if(status) status.innerHTML = '<i class="fa-solid fa-spinner fa-spin"></i> 업로드 중... ('+list.length+'장)';
    var fd = new FormData(); list.forEach(function(f){ fd.append('files', f, f.name); });
    return fetch('/admin/upload-image', { method:'POST', body:fd });
    })
      .then(function(r){ if(!r.ok) throw 0; return r.json(); })
      .then(function(j){
        var urls = j.urls || [];
        if (target === 'thumb' && urls[0]) {
          document.getElementById('thumbInput').value = urls[0];
          document.getElementById('thumbPreview').innerHTML = '<img src="'+urls[0]+'" alt="" style="width:100%;border-radius:8px;border:1px solid var(--line)">';
          scoreSeo();
        } else {
          insertImagesHtml(urls);
        }
        if(status) status.innerHTML = '<i class="fa-solid fa-circle-check" style="color:#1f7a4d"></i> '+urls.length+'장 삽입 완료 — 각 사진의 alt 텍스트를 꼭 채워주세요 (SEO).';
      })
      .catch(function(){ if(status) status.innerHTML = '<i class="fa-solid fa-triangle-exclamation" style="color:#c0392b"></i> 업로드 실패 — 다시 시도해 주세요.'; });
  }
  // 드래그앤드롭
  ['dragenter','dragover'].forEach(function(ev){ ed.addEventListener(ev, function(e){ e.preventDefault(); ed.classList.add('rte-dragover'); }); });
  ['dragleave','drop'].forEach(function(ev){ ed.addEventListener(ev, function(e){ e.preventDefault(); ed.classList.remove('rte-dragover'); }); });
  ed.addEventListener('drop', function(e){ if(e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) upload(e.dataTransfer.files); });
  // 붙여넣기 이미지
  ed.addEventListener('paste', function(e){
    var items = e.clipboardData && e.clipboardData.items; if(!items) return;
    var files=[]; for(var i=0;i<items.length;i++){ if(items[i].kind==='file'){ var f=items[i].getAsFile(); if(f) files.push(f);} }
    if(files.length){ e.preventDefault(); upload(files); }
  });
  if (picker) picker.addEventListener('change', function(){ upload(picker.files); picker.value=''; });
  // 본문 이미지 클릭 → alt 텍스트 편집 (SEO)
  ed.addEventListener('click', function(e){
    var img = e.target.closest('img'); if(!img) return;
    var cur = img.getAttribute('alt')||'';
    if (cur==='이미지 설명을 입력하세요') cur='';
    var v = prompt('이 사진의 설명(alt 텍스트)을 입력하세요. 검색·접근성에 사용됩니다.', cur);
    if (v!==null){ img.setAttribute('alt', v); updateCount(); }
  });
  var thumbPicker = document.getElementById('thumbPicker');
  if (thumbPicker) thumbPicker.addEventListener('change', function(){ upload(thumbPicker.files, 'thumb'); thumbPicker.value=''; });

  // ── FAQ 동적 입력 ──
  var faqList = document.getElementById('faqList');
  var faqsHidden = document.getElementById('faqsHidden');
  var faqs = []; try { faqs = JSON.parse(${JSON.stringify(faqsJson)}) || []; } catch(e){ faqs = []; }
  function renderFaqs(){
    faqList.innerHTML = faqs.map(function(f, i){
      return '<div class="faq-row" data-i="'+i+'">'
        + '<input class="faq-q" placeholder="질문 (예: 임플란트 수술은 아픈가요?)" value="'+(f.q||'').replace(/"/g,"&quot;")+'">'
        + '<textarea class="faq-a" placeholder="답변">'+(f.a||'').replace(/</g,"&lt;")+'</textarea>'
        + '<button type="button" class="faq-del btn-sm" style="color:#c0392b"><i class="fa-solid fa-trash"></i></button>'
        + '</div>';
    }).join('');
  }
  function syncFaqs(){
    var rows = faqList.querySelectorAll('.faq-row');
    faqs = Array.prototype.map.call(rows, function(r){ return { q: r.querySelector('.faq-q').value, a: r.querySelector('.faq-a').value }; })
      .filter(function(f){ return f.q.trim() || f.a.trim(); });
    faqsHidden.value = JSON.stringify(faqs);
    scoreSeo();
  }
  document.getElementById('addFaq').addEventListener('click', function(){ faqs.push({q:'',a:''}); renderFaqs(); });
  faqList.addEventListener('input', syncFaqs);
  faqList.addEventListener('click', function(e){ var d = e.target.closest('.faq-del'); if(d){ d.closest('.faq-row').remove(); syncFaqs(); } });
  renderFaqs();

  // ── 슬러그 자동 생성 ──
  var titleInput = form.querySelector('input[name=title]');
  var slugInput = document.getElementById('slugInput');
  function autoSlug(s){ return s.toLowerCase().replace(/[^\\w가-힣]+/g,'-').replace(/^-+|-+$/g,'').slice(0,60); }
  titleInput.addEventListener('input', scoreSeo);

  // ── SEO 점수 & 미리보기 ──
  var serpTitle = document.getElementById('serpTitle'), serpDesc = document.getElementById('serpDesc'), serpSlug = document.getElementById('serpSlug');
  var metaTitle = document.getElementById('metaTitle'), metaDesc = document.getElementById('metaDesc');
  var excerptInput = document.getElementById('excerptInput'), keywords = document.getElementById('keywords');
  var mtCount = document.getElementById('mtCount'), mdCount = document.getElementById('mdCount');
  var seoScoreEl = document.getElementById('seoScore'), checklist = document.getElementById('seoChecklist');
  function scoreSeo(){
    var title = titleInput.value.trim();
    var mt = (metaTitle.value.trim() || title);
    var md = (metaDesc.value.trim() || excerptInput.value.trim());
    var slug = (slugInput.value.trim() || autoSlug(title) || 'slug');
    var bodyText = (ed.innerText||'').replace(/\\s+/g,' ').trim();
    var kws = keywords.value.split(',').map(function(s){return s.trim();}).filter(Boolean);
    var imgCount = ed.querySelectorAll('img').length;
    var imgNoAlt = Array.prototype.filter.call(ed.querySelectorAll('img'), function(im){ var a=(im.getAttribute('alt')||'').trim(); return !a || a==='이미지 설명을 입력하세요'; }).length;
    var h2 = ed.querySelectorAll('h2,h3').length;
    // 미리보기
    serpTitle.textContent = (mt || '제목 미리보기').slice(0,60) + (mt.length>60?'…':'');
    serpDesc.textContent = (md || '메타 설명이 여기에 표시됩니다.').slice(0,155) + (md.length>155?'…':'');
    serpSlug.textContent = slug;
    mtCount.textContent = mt.length + '자'; mtCount.className = 'ch-count' + (mt.length>=30&&mt.length<=60?' ok':(mt.length>60?' over':''));
    mdCount.textContent = md.length + '자'; mdCount.className = 'ch-count' + (md.length>=70&&md.length<=155?' ok':(md.length>155?' over':''));
    // 체크리스트
    var kwInTitle = kws.length && kws.some(function(k){ return title.indexOf(k)>=0; });
    var kwInBody = kws.length && kws.some(function(k){ return bodyText.indexOf(k)>=0; });
    var checks = [
      { ok: title.length>=8 && title.length<=40, t: '제목 8~40자 (현재 '+title.length+'자)' },
      { ok: md.length>=70 && md.length<=155, t: '메타 설명 70~155자' },
      { ok: bodyText.length>=600, t: '본문 600자 이상 (현재 '+bodyText.length+'자)' },
      { ok: h2>=2, t: '소제목(H2/H3) 2개 이상 (현재 '+h2+'개)' },
      { ok: imgCount>=1, t: '이미지 1장 이상' },
      { ok: imgNoAlt===0, t: imgNoAlt>0 ? ('이미지 alt 미입력 '+imgNoAlt+'개 — 채워주세요') : '모든 이미지 alt 입력됨' },
      { ok: kws.length>=1, t: '키워드 1개 이상' },
      { ok: !!kwInTitle, t: '키워드가 제목에 포함' },
      { ok: !!kwInBody, t: '키워드가 본문에 포함' },
      { ok: faqs.length>=1, t: 'FAQ 1개 이상 (리치결과)' },
    ];
    var passed = checks.filter(function(c){return c.ok;}).length;
    var pct = Math.round(passed/checks.length*100);
    seoScoreEl.textContent = pct;
    seoScoreEl.className = 'seo-score ' + (pct>=80?'good':(pct>=50?'mid':'low'));
    checklist.innerHTML = checks.map(function(c){
      return '<div class="seo-chk '+(c.ok?'on':'off')+'"><i class="fa-solid fa-'+(c.ok?'circle-check':'circle')+'"></i> '+c.t+'</div>';
    }).join('');
  }
  [metaTitle, metaDesc, excerptInput, keywords, slugInput].forEach(function(el){ if(el) el.addEventListener('input', scoreSeo); });

  // ── 미리보기 모달 ──
  var pm = document.getElementById('previewModal');
  document.getElementById('previewBtn').addEventListener('click', function(){
    document.getElementById('pmBody').innerHTML = ed.innerHTML
      + (faqs.length ? '<h2 style="margin-top:2em">자주 묻는 질문</h2>' + faqs.map(function(f){ return '<p><strong>Q. '+f.q+'</strong><br>'+ (f.a||'').replace(/\\n/g,'<br>') +'</p>'; }).join('') : '');
    pm.hidden = false;
  });
  document.getElementById('pmClose').addEventListener('click', function(){ pm.hidden = true; });
  pm.querySelector('.pm-backdrop').addEventListener('click', function(){ pm.hidden = true; });

  // ── 저장 직전 동기화 + 검증 ──
  form.addEventListener('submit', function(e){
    syncBody(); syncFaqs();
    if (!(ed.innerText||'').trim()) { e.preventDefault(); alert('본문을 입력해 주세요.'); return; }
    var noAlt = Array.prototype.filter.call(ed.querySelectorAll('img'), function(im){ var a=(im.getAttribute('alt')||'').trim(); return !a || a==='이미지 설명을 입력하세요'; }).length;
    if (noAlt>0 && !confirm('alt 텍스트가 비어있는 이미지가 '+noAlt+'개 있습니다. SEO에 불리합니다. 그래도 저장할까요?')) { e.preventDefault(); }
  });

  updateCount(); scoreSeo();
})();
</script>`
}

// ── 공지 관리 ──
// 팝업 동시 노출 안내 + 5개 초과 경고 (공지 목록·에디터 공용)
function popupLimitNote(activeCount: number): string {
  const over = activeCount > POPUP_MAX
  return `<div style="display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:0 0 14px;font-size:13px;color:var(--gray-600,#777)">
    <span><i class="fa-solid fa-circle-info" style="color:var(--gold,#b08d57);margin-right:5px"></i>팝업은 최대 ${POPUP_MAX}개까지 동시에 표시됩니다 (PC는 나란히, 모바일은 넘겨보기)</span>
    ${over ? `<span class="badge popup-expired" style="background:#fdf1e4;color:#b35c12;font-weight:700"><i class="fa-solid fa-triangle-exclamation" style="font-size:10px;margin-right:4px"></i>표시 중 ${POPUP_MAX}/${activeCount} — 오래된 것은 숨겨짐</span>` : ''}
  </div>`
}

export function AdminNotices(items: any[], views: Record<string, number> = {}) {
  const today = kstToday()
  const live = allActivePopupNotices(items, today)
  const shown = new Set(live.slice(0, POPUP_MAX).map(n => n.id))
  return adminShell('notices', '공지사항', html`
    <div class="admin-head"><h1>공지사항</h1><a href="/admin/notices/new" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> 새 공지</a></div>
    ${raw(popupLimitNote(live.length))}
    <div class="admin-card">
      <table><thead><tr><th>작성일</th><th>제목</th><th>조회수</th><th>상태</th><th>고정</th><th>팝업</th><th>관리</th></tr></thead><tbody>
      ${raw(items.map(n => {
        const popupLive = live.some(x => x.id === n.id)
        const popupExpired = n.popup && n.popupUntil && n.popupUntil < today
        const popupWaiting = n.popup && !popupLive && !popupExpired
        const ordTxt = typeof n.popupOrder === 'number' ? ` <span style="opacity:.8;font-weight:600">#${n.popupOrder}</span>` : ''
        const popupCell = popupLive
          ? (shown.has(n.id)
            ? `<span class="badge popup-live"><i class="fa-solid fa-bell" style="font-size:10px;margin-right:4px"></i>노출중${ordTxt}${n.popupUntil ? ` <span style="opacity:.8;font-weight:600">~${n.popupUntil}</span>` : ''}</span>`
            : `<span class="badge popup-expired" title="활성 팝업이 ${POPUP_MAX}개를 넘어 이 공지는 표시되지 않습니다">숨겨짐 (${POPUP_MAX}개 초과)</span>`)
          : popupExpired ? `<span class="badge popup-expired">만료</span>`
          : popupWaiting ? `<span class="badge" style="background:#fbf3e6;color:#8a6a35">대기${n.popupStart ? ` ${n.popupStart}~` : ''}</span>` : '-'
        return `<tr>
        <td>${new Date(n.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}</td><td><strong>${n.title}</strong></td>
        <td><i class="fa-regular fa-eye" style="color:var(--gray-600);font-size:12px"></i> ${views[n.id] || 0}</td>
        <td>${pubBadge(n)}</td>
        <td>${n.pinned ? '<span class="badge new">고정</span>' : '-'}</td>
        <td>${popupCell}</td>
        <td>
          <a href="/admin/notices/${n.id}/edit" class="btn-sm" style="color:var(--gold,#b08d57)">수정</a>
          ${!isLive(n) && n.previewToken ? `<a href="/notice/preview/${n.previewToken}" target="_blank" rel="noopener" class="btn-sm" style="color:#2a6f8f">미리보기</a>` : ''}
          <form method="POST" action="/admin/notices/${n.id}/delete" style="display:inline" onsubmit="return confirm('삭제?')"><button class="btn-sm" style="color:#c0392b">삭제</button></form>
        </td></tr>`
      }).join(''))}
      </tbody></table>
    </div>
  `)
}

// 공지 미리보기 링크 상자 (2026-11-13 권민수 원장 Figma 3번)
//  임시저장·비공개·예약 글도 로그인 없이 링크로 실제 게시 화면을 볼 수 있다. 목록·검색엔진에는 안 나옴.
function noticePreviewBox(n: any): string {
  if (!n?.previewToken) return ''
  const path = `/notice/preview/${n.previewToken}`
  const live = isLive(n)
  return `<div class="admin-card" style="background:#f3f7f9;border:1px solid #cfe0e8">
    <h2 style="font-size:1.05rem;margin-bottom:6px"><i class="fa-solid fa-link" style="color:#2a6f8f"></i> 미리보기 링크</h2>
    ${live
      ? `<p style="font-size:13px;color:var(--gray-600)">이 공지는 지금 <strong>게시 중</strong>이라 미리보기 링크를 열면 실제 공지 주소로 넘어갑니다.</p>`
      : `<p style="font-size:13px;color:var(--gray-600);margin-bottom:10px">로그인하지 않은 분도 이 링크로 <strong>실제 게시 화면</strong>을 볼 수 있습니다. 공지사항 목록과 검색엔진에는 나오지 않습니다. 고친 뒤에는 <strong>저장하고</strong> 다시 열어 주세요.</p>`}
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <input id="pvUrl" readonly value="${path}" style="flex:1;min-width:240px;font-size:13px;background:#fff" onfocus="this.select()">
      <button type="button" class="btn btn-outline btn-sm" id="pvCopy"><i class="fa-regular fa-copy"></i> 주소 복사</button>
      <a class="btn btn-outline btn-sm" href="${path}" target="_blank" rel="noopener"><i class="fa-solid fa-desktop"></i> PC 화면으로 열기</a>
      <button type="button" class="btn btn-outline btn-sm" id="pvMobile"><i class="fa-solid fa-mobile-screen"></i> 모바일 크기로 열기</button>
    </div>
    <form method="POST" action="/admin/notices/${n.id}/preview-reset" style="margin-top:10px" onsubmit="return confirm('미리보기 주소를 새로 만들까요? 이전에 보낸 주소는 열리지 않게 됩니다.')">
      <button class="btn-sm" style="background:none;border:none;color:var(--gray-600);text-decoration:underline;cursor:pointer;padding:0;font-size:12.5px">주소 새로 만들기 (이전 주소 막기)</button>
    </form>
    <script>(function(){
      var u=document.getElementById('pvUrl'); u.value=location.origin+u.value;
      document.getElementById('pvCopy').addEventListener('click',function(){var b=this;
        (navigator.clipboard?navigator.clipboard.writeText(u.value):Promise.reject()).catch(function(){u.select();document.execCommand('copy')}).then(function(){b.innerHTML='<i class="fa-solid fa-check"></i> 복사됨';setTimeout(function(){b.innerHTML='<i class="fa-regular fa-copy"></i> 주소 복사'},1600)});});
      document.getElementById('pvMobile').addEventListener('click',function(){window.open(u.value,'pvm','width=400,height=840')});
    })();</script>
  </div>`
}

export function AdminNoticeForm(n?: any, activePopupCount = 0, msg?: string) {
  const edit = !!n
  const action = edit ? `/admin/notices/${n.id}/edit` : '/admin/notices/new'
  const esc = (s: string) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return adminShell('notices', edit ? '공지 수정' : '공지 작성', html`
    <div class="admin-head"><h1>${edit ? '공지 수정' : '공지 작성'}</h1></div>
    ${msg ? html`<div class="admin-card" style="background:#e6f7f5;color:#0d8174;padding:14px 20px">${msg}</div>` : ''}
    ${raw(edit ? noticePreviewBox(n) : '')}
    <div class="admin-card">
      <form method="POST" action="${action}" enctype="multipart/form-data">
        <div class="field"><label>제목 <span class="req">*</span></label><input name="title" required value="${raw(esc(n?.title))}"></div>
        <div class="field"><label>내용 <span class="req">*</span></label><textarea name="body" required style="min-height:200px">${raw(esc(n?.body))}</textarea></div>
        <div class="field"><label>이미지 업로드</label><input type="file" name="imageFile" accept="image/*">
          ${edit && n.image ? html`<div style="margin-top:8px"><img src="${n.image}" alt="" style="max-height:90px;border-radius:6px;border:1px solid var(--line)"></div>` : ''}
        </div>
        <div class="field"><label>또는 이미지 URL</label><input name="image" placeholder="(선택)" value="${raw(esc(n?.image))}"></div>
        <div class="field"><label class="checkbox-row"><input type="checkbox" name="pinned" ${n?.pinned ? 'checked' : ''}> <span>상단 고정 (대표 공지)</span></label></div>

        <div class="field popup-box" style="background:var(--ivory-2,#f6f1e8);border:1px solid var(--line);border-radius:8px;padding:18px 18px 14px;margin-top:6px">
          <label class="checkbox-row" style="font-weight:700">
            <input type="checkbox" name="popup" id="popupToggle" ${n?.popup ? 'checked' : ''}>
            <span><i class="fa-solid fa-bell" style="color:var(--gold,#b08d57);margin-right:6px"></i>홈 화면 팝업으로 띄우기</span>
          </label>
          <p style="margin:8px 0 8px;font-size:13px;color:var(--gray-600,#777)">체크하면 메인 페이지 방문 시 이 공지가 팝업 창으로 표시됩니다. 여러 건이면 <strong>노출 순서</strong> 숫자가 작은 것부터, 순서가 없으면 고정 공지 → 최신 공지 순입니다.</p>
          ${raw(popupLimitNote(activePopupCount))}
          <div id="popupOpts" style="${n?.popup ? '' : 'display:none'}">
            <div style="display:flex;gap:16px;flex-wrap:wrap">
              <div><label style="font-size:13px;color:var(--gray-600,#777)">팝업 시작일 <span style="opacity:.6">(비우면 바로 노출)</span></label><br>
                <input type="date" name="popupStart" value="${raw(esc(n?.popupStart))}" style="margin-top:6px;max-width:200px"></div>
              <div><label style="font-size:13px;color:var(--gray-600,#777)">팝업 종료일 <span style="opacity:.6">(비우면 무기한 노출)</span></label><br>
                <input type="date" name="popupUntil" value="${raw(esc(n?.popupUntil))}" style="margin-top:6px;max-width:200px"></div>
              <div><label style="font-size:13px;color:var(--gray-600,#777)">노출 순서 <span style="opacity:.6">(1이 맨 앞)</span></label><br>
                <input type="number" name="popupOrder" min="1" max="99" value="${raw(n && typeof n.popupOrder === 'number' ? String(n.popupOrder) : '')}" style="margin-top:6px;width:90px"></div>
            </div>
            <p style="font-size:12px;color:var(--gray-600,#777);margin-top:8px">다음 달 진료일정은 시작일을 그달 1일로 넣어 미리 올려 두면, 그날부터 자동으로 팝업이 뜹니다.</p>
          </div>
        </div>

        ${raw(pubBlock(n, '임시저장·비공개로 저장하면 이 화면 위쪽에 <strong>미리보기 링크</strong>가 생겨, 게시 전에 실제 화면을 확인하거나 검토자에게 보낼 수 있습니다.'))}
        <button type="submit" class="btn btn-primary" style="margin-top:8px"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
        <a href="/admin/notices" class="btn btn-outline" style="margin-left:8px">취소</a>
      </form>
    </div>
    <script>
      (function(){
        var t = document.getElementById('popupToggle'), o = document.getElementById('popupOpts');
        if (t && o) t.addEventListener('change', function(){ o.style.display = t.checked ? '' : 'none'; });
      })();
    </script>
  `)
}

// ── 이벤트 관리 ──
export function AdminEvents(items: any[], views: Record<string, number> = {}) {
  const onPopup = new Set(popupEvents(items).map(e => e.id)) // 고정 + 게시 + 진행중 → 홈 팝업 (2026-12-04)
  return adminShell('events', '이벤트', html`
    <div class="admin-head"><h1>이벤트</h1><a href="/admin/events/new" class="btn btn-primary btn-sm"><i class="fa-solid fa-plus"></i> 새 이벤트</a></div>
    <div class="admin-card">
      ${items.length === 0 ? html`<p style="color:var(--gray-600);text-align:center;padding:40px">등록된 이벤트가 없습니다.</p>` : html`
      <table><thead><tr><th>등록일</th><th>제목</th><th>진행 기간</th><th>상태</th><th>게시</th><th>조회수</th><th>고정</th><th>관리</th></tr></thead><tbody>
      ${raw(items.map(e => {
        const st = eventStatus(e)
        const period = (e.startDate || e.endDate)
          ? `${(e.startDate || '').replace(/-/g, '.') || '상시'} ~ ${(e.endDate || '').replace(/-/g, '.') || '상시'}`
          : '상시'
        const badge = st.key === 'ongoing' ? 'background:#1f7a4d;color:#fff' : st.key === 'upcoming' ? 'background:#b08d57;color:#fff' : 'background:#aaa;color:#fff'
        return `<tr>
        <td>${new Date(e.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}</td>
        <td><strong>${esc(e.title)}</strong></td>
        <td style="white-space:nowrap;font-size:13px;color:var(--gray-600)">${period}</td>
        <td><span class="badge" style="${badge}">${st.label}</span></td>
        <td>${pubBadge(e)}</td>
        <td><i class="fa-regular fa-eye" style="color:var(--gray-600);font-size:12px"></i> ${views[e.id] || 0}</td>
        <td style="white-space:nowrap">${!e.pinned ? '-'
          : onPopup.has(e.id) ? '<span class="badge popup-live" title="진행 기간 동안 홈 화면 팝업에 함께 표시됩니다"><i class="fa-solid fa-bell" style="font-size:10px;margin-right:4px"></i>고정 · 팝업 노출중</span>'
          : st.key === 'upcoming' && isLive(e) ? `<span class="badge new" title="시작일부터 홈 화면 팝업에 표시됩니다">고정 · ${esc(e.startDate)}부터 팝업</span>`
          : '<span class="badge new">고정</span>'}</td>
        <td style="white-space:nowrap">
          <a href="/admin/events/${e.id}/edit" class="btn-sm" style="color:var(--gold,#b08d57)">수정</a>
          <form method="POST" action="/admin/events/${e.id}/delete" style="display:inline" onsubmit="return confirm('삭제?')"><button class="btn-sm" style="color:#c0392b">삭제</button></form>
        </td></tr>`
      }).join(''))}
      </tbody></table>`}
    </div>
  `)
}

export function AdminEventForm(ev?: any) {
  const edit = !!ev
  const action = edit ? `/admin/events/${ev.id}/edit` : '/admin/events/new'
  const e = (s: any) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return adminShell('events', edit ? '이벤트 수정' : '이벤트 작성', html`
    <div class="admin-head"><h1>${edit ? '이벤트 수정' : '이벤트 작성'}</h1></div>
    <div class="admin-card">
      <form method="POST" action="${action}" enctype="multipart/form-data">
        <div class="field"><label>제목 <span class="req">*</span></label><input name="title" required value="${raw(e(ev?.title))}" placeholder="예: 구강검진 + 파노라마 촬영 안내"></div>
        <div class="field"><label>한 줄 요약 <span style="font-weight:400;opacity:.6">(목록·카드 노출)</span></label><input name="summary" value="${raw(e(ev?.summary))}" placeholder="목록에 보일 짧은 설명"></div>
        <div class="field"><label>내용 <span class="req">*</span></label><textarea name="body" required style="min-height:200px" placeholder="이벤트 상세 내용을 적어주세요. 줄바꿈은 그대로 반영됩니다.">${raw(e(ev?.body))}</textarea></div>

        <div class="grid-2" style="gap:18px;align-items:start">
          <div class="field"><label>시작일 <span style="font-weight:400;opacity:.6">(비우면 상시)</span></label><input type="date" name="startDate" value="${raw(e(ev?.startDate))}"></div>
          <div class="field"><label>종료일 <span style="font-weight:400;opacity:.6">(비우면 상시)</span></label><input type="date" name="endDate" value="${raw(e(ev?.endDate))}"></div>
        </div>

        <div class="field"><label>대표 이미지 업로드</label><input type="file" name="imageFile" accept="image/*">
          ${edit && ev.image ? html`<div style="margin-top:8px"><img src="${ev.image}" alt="" style="max-height:120px;border-radius:6px;border:1px solid var(--line)"></div>` : ''}
        </div>
        <div class="field"><label>또는 이미지 URL</label><input name="image" placeholder="(선택)" value="${raw(e(ev?.image))}"></div>

        <div class="field"><label class="checkbox-row"><input type="checkbox" name="pinned" ${ev?.pinned ? 'checked' : ''}> <span>상단 고정 (대표 이벤트 · 홈 화면 팝업으로 띄우기)</span></label>
          <p style="margin:6px 0 0;font-size:13px;color:var(--gray-600,#777)"><i class="fa-solid fa-bell" style="color:var(--gold,#b08d57);margin-right:5px"></i>고정한 이벤트는 이벤트 목록 맨 위에 오고, <strong>진행 기간 동안 홈 화면 팝업</strong>에 공지 팝업과 함께 뜹니다. 고정을 풀거나 종료일이 지나면 팝업에서 내려갑니다. (저장 후 1~2분 안에 반영)</p></div>

        <div style="background:var(--ivory-2,#f6f1e8);border:1px solid var(--line);border-radius:8px;padding:14px 16px;font-size:13px;color:var(--gray-600,#777);margin-bottom:18px">
          <i class="fa-solid fa-circle-info" style="color:var(--gold,#b08d57);margin-right:6px"></i>
          의료광고법 준수를 위해 <strong>치료 결과 보장·과장 표현</strong>은 피해주세요. 비급여 비용은 “상담 시 안내” 형태를 권장합니다. (본문 하단에 면책 문구가 자동 표시됩니다.)
        </div>

        ${raw(pubBlock(ev))}
        <button type="submit" class="btn btn-primary" style="margin-top:4px"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
        <a href="/admin/events" class="btn btn-outline" style="margin-left:8px">취소</a>
      </form>
    </div>
  `)
}

// ── 비급여 수가 관리 (항목별 공개/비공개 토글) ──
export function AdminPricing(table: PriceGroup[], saved = false) {
  // 편집 대상 JSON을 안전하게 주입 (</script> 방지)
  const json = JSON.stringify(table).replace(/</g, '\\u003c')
  return adminShell('pricing', '비급여 수가 관리', html`
    <div class="admin-head">
      <h1>비급여 수가 관리</h1>
      <span style="color:var(--gray-600)">항목별 공개/비공개 · 원장 직접 수정</span>
    </div>
    ${saved ? html`<div style="background:#e6f7f5;color:#0d8174;padding:12px 16px;border-radius:10px;margin-bottom:18px;font-size:14px"><i class="fa-solid fa-circle-check"></i> 저장되었습니다. 비용 안내 페이지에 즉시 반영됩니다.</div>` : ''}

    <div class="admin-card" style="margin-bottom:18px">
      <p style="font-size:14px;color:var(--gray-600);margin:0;line-height:1.7">
        <i class="fa-solid fa-circle-info" style="color:var(--brand-accent)"></i>
        각 항목의 <strong>공개</strong> 체크를 끄면 해당 항목은 <strong>비용 안내(/pricing) 페이지에 노출되지 않습니다.</strong>
        모든 항목이 꺼진 그룹(카테고리)은 페이지에서 통째로 숨겨집니다. 수정 후 반드시 하단 <strong>저장</strong>을 눌러주세요.
        가격에는 숫자(예: <code>500,000</code>) 또는 문구(예: <code>본인부담금</code>, <code>4,000,000 ~</code>)를 입력할 수 있습니다.
      </p>
    </div>

    <form method="POST" action="/admin/pricing" id="price-form">
      <input type="hidden" name="data" id="price-data">
      <div id="price-groups"></div>
      <div style="margin:18px 0 30px">
        <button type="button" class="btn btn-outline" id="add-group"><i class="fa-solid fa-plus"></i> 카테고리 추가</button>
      </div>
      <div style="position:sticky;bottom:0;background:var(--gray-100);padding:16px 0;border-top:1px solid var(--gray-200,#e5e5e5)">
        <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
        <a href="/pricing" target="_blank" class="btn btn-outline" style="margin-left:8px"><i class="fa-solid fa-arrow-up-right-from-square"></i> 공개 페이지 미리보기</a>
      </div>
    </form>

    <style>
      .pg-card{background:#fffeee;border-radius:14px;padding:20px 22px;box-shadow:var(--shadow-sm);border:1px solid var(--gray-100);margin-bottom:18px}
      .pg-head{display:flex;gap:10px;align-items:center;margin-bottom:14px;flex-wrap:wrap}
      .pg-head input{padding:9px 11px;border:1px solid var(--gray-200,#ddd);border-radius:8px;font-size:14px}
      .pg-cat{font-weight:700;flex:1;min-width:160px}
      .pg-icon{width:120px}
      .pg-note{width:100%;padding:8px 11px;border:1px solid var(--gray-200,#ddd);border-radius:8px;font-size:13px;margin-bottom:12px}
      .pr-row{display:grid;grid-template-columns:1.3fr 1.1fr 1fr auto auto;gap:8px;align-items:center;padding:7px 0;border-bottom:1px dashed var(--gray-100)}
      .pr-row input[type=text]{padding:8px 10px;border:1px solid var(--gray-200,#ddd);border-radius:7px;font-size:13.5px;width:100%}
      .pr-row.hidden-row{opacity:.42}
      .pr-pub{display:flex;align-items:center;gap:6px;font-size:12.5px;color:var(--gray-600);white-space:nowrap;font-weight:600}
      .pr-pub input{width:17px;height:17px}
      .pr-del,.pg-del{background:transparent;border:none;color:#c0392b;cursor:pointer;font-size:14px;padding:6px 8px}
      .pr-head{display:grid;grid-template-columns:1.3fr 1.1fr 1fr auto auto;gap:8px;font-size:11px;font-weight:700;color:var(--gray-600);text-transform:uppercase;padding-bottom:4px}
      .pg-actions{margin-top:12px}
      @media(max-width:768px){.pr-row,.pr-head{grid-template-columns:1fr 1fr;}.pr-head{display:none}}
    </style>

    <script>${raw(`
    (function(){
      var DATA = ${json};
      var ICON_HINT = '아이콘(FontAwesome 이름, 예: tooth, crown, screwdriver-wrench)';
      var root = document.getElementById('price-groups');
      function el(tag, cls, attrs){ var n=document.createElement(tag); if(cls)n.className=cls; if(attrs)for(var k in attrs)n.setAttribute(k,attrs[k]); return n; }
      function rowEl(r){
        var row = el('div','pr-row');
        if(r.published===false) row.classList.add('hidden-row');
        var i1=el('input',null,{type:'text',placeholder:'항목명 (예: 크라운)'}); i1.value=r.item||''; i1.dataset.f='item';
        var i2=el('input',null,{type:'text',placeholder:'세부 (예: 지르코니아, 선택)'}); i2.value=r.type||''; i2.dataset.f='type';
        var i3=el('input',null,{type:'text',placeholder:'가격 (예: 500,000)'}); i3.value=r.price||''; i3.dataset.f='price';
        var pub=el('label','pr-pub');
        var cb=el('input',null,{type:'checkbox'}); cb.checked=(r.published!==false); cb.dataset.f='published';
        cb.addEventListener('change',function(){ row.classList.toggle('hidden-row', !cb.checked); });
        pub.appendChild(cb); pub.appendChild(document.createTextNode('공개'));
        var del=el('button','pr-del',{type:'button',title:'행 삭제'}); del.innerHTML='<i class="fa-solid fa-trash"></i>';
        del.addEventListener('click',function(){ row.remove(); });
        row.appendChild(i1); row.appendChild(i2); row.appendChild(i3); row.appendChild(pub); row.appendChild(del);
        return row;
      }
      function groupEl(g){
        var card=el('div','pg-card');
        var head=el('div','pg-head');
        var cat=el('input','pg-cat',{type:'text',placeholder:'카테고리 (예: 보철치료)'}); cat.value=g.category||''; cat.dataset.f='category';
        var icon=el('input','pg-icon',{type:'text',placeholder:'아이콘',title:ICON_HINT}); icon.value=g.icon||'tooth'; icon.dataset.f='icon';
        var gdel=el('button','pg-del',{type:'button',title:'카테고리 삭제'}); gdel.innerHTML='<i class="fa-solid fa-trash-can"></i> 카테고리 삭제';
        gdel.addEventListener('click',function(){ if(confirm('이 카테고리와 하위 항목을 모두 삭제할까요?')) card.remove(); });
        head.appendChild(cat); head.appendChild(icon); head.appendChild(gdel);
        var note=el('input','pg-note',{type:'text',placeholder:'카테고리 설명 (선택)'}); note.value=g.note||''; note.dataset.f='note';
        var hd=el('div','pr-head'); hd.innerHTML='<span>항목명</span><span>세부</span><span>가격</span><span>공개</span><span></span>';
        var rows=el('div'); rows.className='pg-rows';
        (g.rows||[]).forEach(function(r){ rows.appendChild(rowEl(r)); });
        var act=el('div','pg-actions');
        var addr=el('button','btn btn-outline btn-sm',{type:'button'}); addr.innerHTML='<i class="fa-solid fa-plus"></i> 항목 추가';
        addr.addEventListener('click',function(){ rows.appendChild(rowEl({published:true})); });
        act.appendChild(addr);
        card.appendChild(head); card.appendChild(note); card.appendChild(hd); card.appendChild(rows); card.appendChild(act);
        return card;
      }
      DATA.forEach(function(g){ root.appendChild(groupEl(g)); });
      document.getElementById('add-group').addEventListener('click',function(){
        root.appendChild(groupEl({category:'',icon:'tooth',rows:[{published:true}]}));
      });
      document.getElementById('price-form').addEventListener('submit',function(){
        var out=[];
        root.querySelectorAll('.pg-card').forEach(function(card){
          var g={category:'',icon:'tooth',note:'',rows:[]};
          card.querySelector('.pg-head .pg-cat') && (g.category=card.querySelector('.pg-cat').value.trim());
          g.icon=(card.querySelector('.pg-icon').value.trim())||'tooth';
          g.note=card.querySelector('.pg-note').value.trim();
          card.querySelectorAll('.pr-row').forEach(function(row){
            var r={};
            row.querySelectorAll('[data-f]').forEach(function(inp){
              if(inp.dataset.f==='published') r.published=inp.checked;
              else r[inp.dataset.f]=inp.value.trim();
            });
            if(r.item||r.price) g.rows.push(r);
          });
          if(g.category && g.rows.length) out.push(g);
        });
        document.getElementById('price-data').value=JSON.stringify(out);
      });
    })();
    `)}</script>
  `)
}

// ── 칼럼 카테고리 관리 (2026-09-23 원장 요청: 추가·이름변경·삭제·순서 직접 관리) ──
//   usage: slug별 사용 중인 칼럼 수 — 1개 이상이면 삭제 비활성
export function AdminColumnCategories(cats: ColumnCategory[], usage: Record<string, number>, msg?: { ok?: string; error?: string }) {
  const last = cats.length - 1
  return adminShell('column-categories', '칼럼 카테고리', html`
    <div class="admin-head">
      <h1>칼럼 카테고리</h1>
      <a href="/admin/columns" class="btn btn-outline btn-sm"><i class="fa-solid fa-pen-nib"></i> 칼럼 목록</a>
    </div>
    ${msg?.ok ? html`<div style="background:#e6f7f5;color:#0d8174;padding:12px 16px;border-radius:10px;margin-bottom:18px;font-size:14px"><i class="fa-solid fa-circle-check"></i> ${msg.ok}</div>` : ''}
    ${msg?.error ? html`<div style="background:#fdecea;color:#c0392b;padding:12px 16px;border-radius:10px;margin-bottom:18px;font-size:14px"><i class="fa-solid fa-triangle-exclamation"></i> ${msg.error}</div>` : ''}

    <div class="admin-card" style="margin-bottom:18px">
      <p style="font-size:14px;color:var(--gray-600);margin:0;line-height:1.7">
        <i class="fa-solid fa-circle-info" style="color:var(--brand-accent)"></i>
        칼럼 작성 화면의 <strong>진료 카테고리</strong> 선택지와 <strong>/column</strong> 필터가 이 목록 순서대로 노출됩니다.
        <strong>이름 변경</strong>은 표기명만 바뀌고 기존 칼럼의 분류(주소 <code>?cat=slug</code>)는 그대로 유지됩니다.
        칼럼이 1개 이상 속한 카테고리는 삭제할 수 없습니다(먼저 해당 칼럼의 카테고리를 옮겨 주세요).
      </p>
    </div>

    <div class="admin-card">
      <table><thead><tr><th style="width:90px">순서</th><th>표기명</th><th>slug (주소)</th><th>칼럼 수</th><th style="width:240px">관리</th></tr></thead><tbody>
      ${raw(cats.map((cat, i) => {
        const n = usage[cat.slug] || 0
        return `<tr>
        <td style="white-space:nowrap">
          <form method="POST" action="/admin/column-categories/${esc(cat.slug)}/move" style="display:inline"><input type="hidden" name="dir" value="up"><button class="btn-sm" title="위로" ${i === 0 ? 'disabled style="opacity:.3"' : ''}><i class="fa-solid fa-arrow-up"></i></button></form>
          <form method="POST" action="/admin/column-categories/${esc(cat.slug)}/move" style="display:inline"><input type="hidden" name="dir" value="down"><button class="btn-sm" title="아래로" ${i === last ? 'disabled style="opacity:.3"' : ''}><i class="fa-solid fa-arrow-down"></i></button></form>
        </td>
        <td>
          <form method="POST" action="/admin/column-categories/${esc(cat.slug)}/rename" style="display:flex;gap:6px;align-items:center">
            <input type="text" name="name" value="${esc(cat.name)}" required maxlength="30" style="padding:8px 10px;border:1px solid var(--gray-200,#ddd);border-radius:7px;font-size:14px;min-width:160px">
            <button class="btn-sm btn-outline" type="submit">이름 저장</button>
          </form>
        </td>
        <td><code>${esc(cat.slug)}</code> <a href="/column?cat=${esc(cat.slug)}" target="_blank" style="font-size:12px;color:var(--gray-400);margin-left:6px"><i class="fa-solid fa-arrow-up-right-from-square"></i></a></td>
        <td>${n}</td>
        <td>
          ${n > 0
            ? `<button class="btn-sm" disabled title="칼럼 ${n}개가 사용 중" style="color:var(--gray-400);cursor:not-allowed"><i class="fa-solid fa-trash"></i> 삭제 불가 (${n}개 사용)</button>`
            : `<form method="POST" action="/admin/column-categories/${esc(cat.slug)}/delete" style="display:inline" onsubmit="return confirm('「${esc(cat.name).replace(/'/g, '')}」 카테고리를 삭제할까요?')"><button class="btn-sm" style="color:#c0392b"><i class="fa-solid fa-trash"></i> 삭제</button></form>`}
        </td></tr>`
      }).join(''))}
      </tbody></table>
    </div>

    <div class="admin-card">
      <h2 style="font-size:1.2rem;margin-bottom:16px"><i class="fa-solid fa-plus" style="color:var(--brand-accent)"></i> 카테고리 추가</h2>
      <form method="POST" action="/admin/column-categories/new" style="display:grid;grid-template-columns:1fr 1fr auto;gap:12px;align-items:end">
        <div class="field" style="margin:0"><label>표기명 <span class="req">*</span></label>
          <input type="text" name="name" id="catName" required maxlength="30" placeholder="예: 소아치과"></div>
        <div class="field" style="margin:0"><label>slug (주소용 영문, 비우면 자동) <span style="font-weight:500;color:var(--gray-400);font-size:12px">소문자·숫자·하이픈 2~30자</span></label>
          <input type="text" name="slug" id="catSlug" maxlength="30" pattern="[a-z0-9-]{2,30}" placeholder="예: pediatric"></div>
        <button type="submit" class="btn btn-primary"><i class="fa-solid fa-plus"></i> 추가</button>
      </form>
      <p style="font-size:12.5px;color:var(--gray-400);margin-top:10px">slug는 한 번 정하면 바꿀 수 없습니다(주소·검색 색인에 사용). 영문 이름은 그대로, 한글 이름은 로마자로 자동 변환됩니다.</p>
    </div>
    <script>${raw(`
    (function(){
      var name=document.getElementById('catName'), slug=document.getElementById('catSlug'); if(!name||!slug) return;
      var touched=false; slug.addEventListener('input',function(){ touched=slug.value.length>0; });
      name.addEventListener('input',function(){
        if(touched) return;
        var s=name.value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,30);
        slug.value=s.length>=2?s:'';
      });
    })();
    `)}</script>
  `)
}

// ── 비포애프터 카테고리 관리 (2026-12-04 권민수 원장 요청: 칼럼 카테고리와 같은 화면) ──
//   usage: slug별 사례 수(임시저장·비공개 포함) — 1건 이상이면 삭제 비활성
export function AdminCaseCategories(cats: CaseCategory[], usage: Record<string, number>, msg?: { ok?: string; error?: string }) {
  const last = cats.length - 1
  return adminShell('case-categories', '비포애프터 카테고리', html`
    <div class="admin-head">
      <h1>비포애프터 카테고리</h1>
      <a href="/admin/cases" class="btn btn-outline btn-sm"><i class="fa-solid fa-images"></i> 사례 목록</a>
    </div>
    ${msg?.ok ? html`<div style="background:#e6f7f5;color:#0d8174;padding:12px 16px;border-radius:10px;margin-bottom:18px;font-size:14px"><i class="fa-solid fa-circle-check"></i> ${msg.ok}</div>` : ''}
    ${msg?.error ? html`<div style="background:#fdecea;color:#c0392b;padding:12px 16px;border-radius:10px;margin-bottom:18px;font-size:14px"><i class="fa-solid fa-triangle-exclamation"></i> ${msg.error}</div>` : ''}

    <div class="admin-card" style="margin-bottom:18px">
      <p style="font-size:14px;color:var(--gray-600);margin:0;line-height:1.7">
        <i class="fa-solid fa-circle-info" style="color:var(--brand-accent)"></i>
        비포애프터 등록 화면의 <strong>진료 카테고리</strong> 선택지와 <strong>/cases</strong> 분야 필터가 이 목록 순서대로 노출됩니다(필터에는 사례가 있는 카테고리만 보입니다).
        <strong>이름 변경</strong>은 표기명만 바뀌고 기존 사례의 분류(주소 <code>?cat=slug</code>)는 그대로 유지됩니다.
        사례가 1건 이상 속한 카테고리는 삭제할 수 없습니다(먼저 해당 사례의 카테고리를 옮겨 주세요).
      </p>
    </div>

    <div class="admin-card">
      <table><thead><tr><th style="width:90px">순서</th><th>표기명</th><th>slug (주소)</th><th>사례 수</th><th style="width:240px">관리</th></tr></thead><tbody>
      ${raw(cats.map((cat, i) => {
        const n = usage[cat.slug] || 0
        return `<tr>
        <td style="white-space:nowrap">
          <form method="POST" action="/admin/case-categories/${esc(cat.slug)}/move" style="display:inline"><input type="hidden" name="dir" value="up"><button class="btn-sm" title="위로" ${i === 0 ? 'disabled style="opacity:.3"' : ''}><i class="fa-solid fa-arrow-up"></i></button></form>
          <form method="POST" action="/admin/case-categories/${esc(cat.slug)}/move" style="display:inline"><input type="hidden" name="dir" value="down"><button class="btn-sm" title="아래로" ${i === last ? 'disabled style="opacity:.3"' : ''}><i class="fa-solid fa-arrow-down"></i></button></form>
        </td>
        <td>
          <form method="POST" action="/admin/case-categories/${esc(cat.slug)}/rename" style="display:flex;gap:6px;align-items:center">
            <input type="text" name="name" value="${esc(cat.name)}" required maxlength="30" style="padding:8px 10px;border:1px solid var(--gray-200,#ddd);border-radius:7px;font-size:14px;min-width:160px">
            <button class="btn-sm btn-outline" type="submit">이름 저장</button>
          </form>
        </td>
        <td><code>${esc(cat.slug)}</code> <a href="/cases?cat=${esc(cat.slug)}" target="_blank" style="font-size:12px;color:var(--gray-400);margin-left:6px"><i class="fa-solid fa-arrow-up-right-from-square"></i></a></td>
        <td>${n}</td>
        <td>
          ${n > 0
            ? `<button class="btn-sm" disabled title="사례 ${n}건이 사용 중" style="color:var(--gray-400);cursor:not-allowed"><i class="fa-solid fa-trash"></i> 삭제 불가 (${n}건 사용)</button>`
            : `<form method="POST" action="/admin/case-categories/${esc(cat.slug)}/delete" style="display:inline" onsubmit="return confirm('「${esc(cat.name).replace(/'/g, '')}」 카테고리를 삭제할까요?')"><button class="btn-sm" style="color:#c0392b"><i class="fa-solid fa-trash"></i> 삭제</button></form>`}
        </td></tr>`
      }).join(''))}
      </tbody></table>
    </div>

    <div class="admin-card">
      <h2 style="font-size:1.2rem;margin-bottom:16px"><i class="fa-solid fa-plus" style="color:var(--brand-accent)"></i> 카테고리 추가</h2>
      <form method="POST" action="/admin/case-categories/new" style="display:grid;grid-template-columns:1fr 1fr auto;gap:12px;align-items:end">
        <div class="field" style="margin:0"><label>표기명 <span class="req">*</span></label>
          <input type="text" name="name" id="catName" required maxlength="30" placeholder="예: 소아치과"></div>
        <div class="field" style="margin:0"><label>slug (주소용 영문, 비우면 자동) <span style="font-weight:500;color:var(--gray-400);font-size:12px">소문자·숫자·하이픈 2~30자</span></label>
          <input type="text" name="slug" id="catSlug" maxlength="30" pattern="[a-z0-9-]{2,30}" placeholder="예: pediatric"></div>
        <button type="submit" class="btn btn-primary"><i class="fa-solid fa-plus"></i> 추가</button>
      </form>
      <p style="font-size:12.5px;color:var(--gray-400);margin-top:10px">slug는 한 번 정하면 바꿀 수 없습니다(주소·검색 색인에 사용). 영문 이름은 그대로, 한글 이름은 로마자로 자동 변환됩니다.</p>
    </div>
    <script>${raw(`
    (function(){
      var name=document.getElementById('catName'), slug=document.getElementById('catSlug'); if(!name||!slug) return;
      var touched=false; slug.addEventListener('input',function(){ touched=slug.value.length>0; });
      name.addEventListener('input',function(){
        if(touched) return;
        var s=name.value.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,30);
        slug.value=s.length>=2?s:'';
      });
    })();
    `)}</script>
  `)
}

// ── 알림 설정 (2026-11-04 원장 요청: 받는 사람·텔레그램·미처리 재알림) ──
export function AdminSettings(st: { emails: string[]; telegramToken?: string; telegramChatId?: string; remindOn: boolean; remindHours: number }, msg?: string) {
  const e = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return adminShell('settings', '알림 설정', html`
    <div class="admin-head"><h1>알림 설정</h1></div>
    ${msg ? html`<div class="admin-card" style="background:#e6f7f5;color:#0d8174;padding:14px 20px">${msg}</div>` : ''}
    <form method="POST" action="/admin/settings">
      <div class="admin-card">
        <h2 style="font-size:1.15rem;margin-bottom:8px"><i class="fa-solid fa-envelope" style="color:var(--brand-accent)"></i> 예약 알림 메일 받는 사람</h2>
        <p style="font-size:13px;color:var(--gray-600);margin-bottom:12px">새 예약이 들어오면 아래 주소로 바로 메일이 갑니다. 여러 명이면 한 줄에 하나씩 적어 주세요.</p>
        <textarea name="emails" style="width:100%;min-height:90px" placeholder="예: 365allcaredc@gmail.com">${raw(e(st.emails.join('\n')))}</textarea>
      </div>
      <div class="admin-card">
        <h2 style="font-size:1.15rem;margin-bottom:8px"><i class="fa-solid fa-clock-rotate-left" style="color:var(--brand-accent)"></i> 미처리 예약 다시 알림</h2>
        <label class="checkbox-row" style="margin-bottom:10px"><input type="checkbox" name="remindOn" ${st.remindOn ? 'checked' : ''}> <span>'신규' 상태로 오래 남은 예약을 한 번 더 알림</span></label>
        <div style="display:flex;align-items:center;gap:8px;font-size:14px">접수 후 <input type="number" name="remindHours" min="1" max="48" value="${st.remindHours}" style="width:80px"> 시간이 지나도 상태가 '신규'이면 다시 알림</div>
        <p style="font-size:12.5px;color:var(--gray-600);margin-top:10px">30분마다 확인하며, 밤(21시~9시)에는 보내지 않고 아침 9시에 모아서 보냅니다. 한 예약당 한 번만 다시 알립니다.</p>
      </div>
      <div class="admin-card">
        <h2 style="font-size:1.15rem;margin-bottom:8px"><i class="fa-brands fa-telegram" style="color:#229ED9"></i> 텔레그램 알림 <span style="font-size:12px;font-weight:600;color:var(--gray-400)">선택</span></h2>
        <p style="font-size:13px;color:var(--gray-600);margin-bottom:12px">휴대폰으로 바로 받고 싶으면 텔레그램 봇을 연결하세요. 메일과 함께 같은 내용이 텔레그램으로 옵니다. (카카오톡 알림톡은 유료 발송 대행사 계약이 필요해 텔레그램을 먼저 제공합니다.)</p>
        <div class="grid-2" style="gap:14px">
          <div class="field"><label>봇 토큰</label><input name="telegramToken" value="${raw(e(st.telegramToken))}" placeholder="123456:ABC... (@BotFather에서 발급)" autocomplete="off"></div>
          <div class="field"><label>채팅 ID</label><input name="telegramChatId" value="${raw(e(st.telegramChatId))}" placeholder="예: 123456789"></div>
        </div>
        <details style="font-size:13px;color:var(--gray-600)"><summary style="cursor:pointer;font-weight:600">연결 방법</summary>
          <ol style="padding-left:18px;margin-top:8px;line-height:1.8">
            <li>텔레그램에서 <strong>@BotFather</strong> 검색 → /newbot → 봇 이름 입력 → 받은 <strong>토큰</strong>을 위 칸에 붙여넣기</li>
            <li>만든 봇과 대화방을 열고 아무 말이나 한 번 보내기</li>
            <li>아래 '채팅 ID 자동 찾기'를 누르면 채팅 ID가 채워집니다 (단체방에서 받으려면 봇을 방에 초대한 뒤 그 방에서 한 번 말하기)</li>
          </ol>
        </details>
      </div>
      <button type="submit" class="btn btn-primary"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
      <button type="submit" formaction="/admin/settings/telegram-find" class="btn btn-outline" style="margin-left:8px">채팅 ID 자동 찾기</button>
      <button type="submit" formaction="/admin/settings/test" class="btn btn-outline" style="margin-left:8px">저장하고 시험 알림 보내기</button>
    </form>
  `)
}

// ── 진료일정 입력 (2026-11-04 원장 요청: 달력 이미지를 매달 제작사에 맡기지 않도록) ──
export function AdminSchedule(sc: Schedule, ym: string, prevYm: string, nextYm: string, msg?: string) {
  const [y, m] = ym.split('-').map(Number)
  const days = daysInMonth(ym)
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay()
  const label: Record<string, string> = { open: '진료', night: '야간진료', holiday: '공휴일 진료(~14:00)', closed: '휴진', custom: '직접 입력…' }
  const ver = scheduleVersion(sc, ym)
  const pngReady = sc.pngs[ym] === ver
  const cells: string[] = []
  for (let i = 0; i < first; i++) cells.push('<div class="sc-cell sc-empty"></div>')
  days.forEach((d, i) => {
    const st = stateOf(sc, d), def = defaultState(d), wd = (first + i) % 7
    const cu = st === 'custom' ? sc.customs[d] : undefined
    const ev = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
    // 2026-11-13 권민수 원장 Figma 4번: '직접 입력…' 을 고르면 문구·시간 칸이 열린다(시간 비우면 종일 휴진)
    cells.push(`<div class="sc-cell sc-${st}${st !== def ? ' sc-changed' : ''}"><span class="sc-num${wd === 0 || isHoliday(d) ? ' sun' : wd === 6 ? ' sat' : ''}">${i + 1}${isHoliday(d) ? ' <small>공휴일</small>' : ''}</span>
      <select name="d_${d}" onchange="scSel(this,'${def}')">${DAY_STATES.map(v => `<option value="${v}"${v === st ? ' selected' : ''}>${label[v]}${v === def ? ' (기본)' : ''}</option>`).join('')}</select>
      <div class="sc-cus"${st === 'custom' ? '' : ' hidden'}>
        <input name="cl_${d}" maxlength="${CUSTOM_LABEL_MAX}" placeholder="예: 단축진료" value="${ev(cu?.label)}" aria-label="${i + 1}일 상태 문구">
        <input type="time" name="cf_${d}" value="${ev(cu?.from)}" aria-label="${i + 1}일 진료 시작">
        <input type="time" name="ct_${d}" value="${ev(cu?.to)}" aria-label="${i + 1}일 진료 끝">
      </div></div>`)
  })
  const e = (v: any) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  return adminShell('schedule', '진료일정', html`
    <style>
      .sc-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:6px}
      .sc-head{font-size:12px;font-weight:700;color:var(--gray-600);text-align:center;padding:6px 0}
      .sc-cell{border:1px solid var(--gray-100);border-radius:8px;padding:8px;min-height:74px;background:#fff;display:flex;flex-direction:column;gap:6px}
      .sc-cell select{font-size:12px;padding:4px;border:1px solid var(--gray-100);border-radius:4px;width:100%}
      .sc-empty{border:none;background:none}
      .sc-num{font-weight:800}.sc-num.sun{color:#a33}.sc-num.sat{color:#2a4d7a}.sc-num small{font-size:10.5px;font-weight:700}
      .sc-night{background:#faf4e8}.sc-closed{background:#f7e3df;border-color:#e3b3aa}.sc-holiday{background:#fbeeee}
      .sc-custom{background:#fffaf0;border-color:#d9c39a}
      .sc-cus{display:flex;flex-direction:column;gap:4px}.sc-cus[hidden]{display:none}
      .sc-cus input{font-size:12px;padding:4px 5px;border:1px solid #d9c39a;border-radius:4px;width:100%;min-width:0;background:#fff}
      .sc-changed{box-shadow:inset 0 0 0 2px var(--brand-accent,#b08d57)}
      .sc-bg{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;margin:6px 0 16px}
      .sc-bg-thumb{width:84px;aspect-ratio:1050/1485;border:1px solid var(--gray-100);border-radius:6px;background:#fffeee center/cover no-repeat;flex:none}
      .sc-out{display:flex;gap:28px;flex-wrap:wrap;align-items:flex-start}
      .sc-dl{display:flex;flex-direction:column;gap:10px;min-width:240px}
      .sc-png-st{font-size:12.5px;color:var(--gray-600)}
      .sc-dl .is-wait{opacity:.6}
      @media(max-width:768px){.sc-cell select{font-size:11px}.sc-grid{gap:3px}.sc-cell{padding:4px;min-height:60px}}
    </style>
    <div class="admin-head"><h1>진료일정</h1>
      <div style="display:flex;gap:8px;align-items:center"><a href="/admin/schedule?ym=${prevYm}" class="btn btn-outline btn-sm">‹ 이전 달</a><strong style="font-size:1.1rem">${y}년 ${m}월</strong><a href="/admin/schedule?ym=${nextYm}" class="btn btn-outline btn-sm">다음 달 ›</a></div></div>
    ${msg ? html`<div class="admin-card" style="background:#e6f7f5;color:#0d8174;padding:14px 20px">${msg}</div>` : ''}
    <form method="POST" action="/admin/schedule?ym=${ym}" id="scForm">
      <div class="admin-card">
        <p style="font-size:13px;color:var(--gray-600);margin-bottom:14px">월·화·목은 기본이 <strong>야간진료</strong>, 법정 공휴일은 <strong>공휴일 진료(09:30~14:00)</strong>, 나머지는 <strong>진료</strong>입니다. <strong>휴진하는 날</strong>(격주 일요일·공휴일 휴진 등)과 기본과 다른 날만 바꾸고 저장하세요. 바뀐 날은 금색 테두리로 표시됩니다. 여기서 정한 휴진일·공휴일은 홈페이지 상단 '진료중' 표시에도 그대로 반영됩니다.</p>
        <p style="font-size:13px;color:var(--gray-600);margin:-6px 0 14px"><strong>직접 입력…</strong>을 고르면 그날의 문구(${CUSTOM_LABEL_MAX}자까지, 예: 단축진료·오후 휴진)와 진료 시간을 적을 수 있습니다. 시간을 적으면 그 시간만 진료로, <strong>시간을 비우면 종일 휴진</strong>으로 표시됩니다(예약 문의에서도 그날은 고를 수 없음). 달력 이미지·진료일정 페이지·상단 진료 상태에 모두 반영됩니다.</p>
        <div class="sc-grid">${raw(['일', '월', '화', '수', '목', '금', '토'].map(h => `<div class="sc-head">${h}</div>`).join(''))}${raw(cells.join(''))}</div>
      </div>
      <div class="admin-card">
        <div class="field"><label>달력 아래 안내 문구 <span style="font-weight:400;color:var(--gray-400);font-size:12px">비우면 '${m}월 진료일정을 참고하여 내원 부탁드립니다.'</span></label>
          <input name="note" maxlength="60" value="${raw(e(sc.notes[ym]))}"></div>
        <div class="field"><label>${m}월 배경 이미지 <span style="font-weight:400;color:var(--gray-400);font-size:12px">비우면 단색 배경 · 세로 사진 권장(자동으로 1050×1485에 맞춰 잘림)</span></label>
          <div class="sc-bg">
            <div class="sc-bg-thumb" id="scBgThumb" style="${sc.bgs[ym] ? `background-image:url('/schedule/${ym}.svg?v=${ver}')` : ''}"></div>
            <div style="flex:1;min-width:220px">
              <input type="file" accept="image/jpeg,image/png,image/webp" id="scBgFile">
              <input type="hidden" name="bgData" id="scBgData">
              <p id="scBgMsg" style="font-size:12.5px;color:var(--gray-600);margin-top:6px">${sc.bgs[ym] ? '배경 이미지가 등록되어 있습니다. 새 파일을 고르면 바뀝니다.' : '등록된 배경 없음 (단색)'}</p>
              ${sc.bgs[ym] ? raw(`<label class="checkbox-row" style="margin-top:6px"><input type="checkbox" name="bgRemove" value="1"> <span>배경 이미지 지우고 단색으로</span></label>`) : ''}
            </div>
          </div></div>
        <label class="checkbox-row"><input type="checkbox" name="popup" ${sc.popupMonths.includes(ym) ? 'checked' : ''}> <span><strong>${m}월 1일부터 말일까지 홈 화면 팝업으로 자동 노출</strong> (공지 팝업 맨 앞에 표시)</span></label>
        <p style="font-size:12.5px;color:var(--gray-600);margin-top:10px">저장하면 ① 아래 세로형 달력 이미지(SVG·PNG)가 자동으로 만들어지고 ② 홈페이지 <a href="/schedule" target="_blank" style="color:var(--brand-accent)">진료일정 페이지</a>에 올라가며 ③ 예약 문의 화면에서 휴진일은 고를 수 없게 막힙니다.</p>
        <button type="submit" class="btn btn-primary" style="margin-top:12px"><i class="fa-solid fa-floppy-disk"></i> 저장</button>
      </div>
    </form>
    <div class="admin-card">
      <h2 style="font-size:1.1rem;margin-bottom:12px">자동 생성 달력 (세로형 ${CAL_W}×${CAL_H})</h2>
      <div class="sc-out">
        <img id="scPreview" src="/schedule/${ym}.svg?v=${ver}" alt="${m}월 진료일정" width="${CAL_W}" height="${CAL_H}" style="max-width:360px;width:100%;height:auto;border:1px solid var(--gray-100);border-radius:8px">
        <div class="sc-dl">
          <a class="btn btn-primary${pngReady ? '' : ' is-wait'}" id="scPngDl" href="/schedule/${ym}.png?v=${ver}&dl=1" download="allcaredc-schedule-${ym}.png"><i class="fa-solid fa-download"></i> PNG 내려받기</a>
          <a class="btn btn-outline" href="/schedule/${ym}.svg?v=${ver}&dl=1" download="allcaredc-schedule-${ym}.svg"><i class="fa-solid fa-download"></i> SVG 내려받기</a>
          <button type="button" class="btn btn-outline" id="scPngMake"><i class="fa-solid fa-rotate"></i> PNG 다시 만들기</button>
          <p class="sc-png-st" id="scPngSt">${pngReady ? 'PNG 준비됨' : 'PNG 만드는 중…'}</p>
          <p style="font-size:12.5px;color:var(--gray-600)">블로그·카카오 채널에는 <strong>PNG</strong>를 올리세요. 배경 사진과 로고가 파일 안에 들어 있어 어디에 올려도 빠지지 않습니다.<br>이미지 주소: <a href="/schedule/${ym}.png" target="_blank">/schedule/${ym}.png</a> · <a href="/schedule/${ym}.svg" target="_blank">.svg</a></p>
        </div>
      </div>
    </div>
    <script>
    function scSel(sel, def){
      var cell=sel.parentNode, v=sel.value, box=cell.querySelector('.sc-cus');
      cell.className='sc-cell sc-'+v+(v!==def?' sc-changed':'');
      if(box){ box.hidden = v!=='custom'; if(v==='custom'){ var l=box.querySelector('input'); if(l&&!l.value) l.focus(); } }
    }
    (function(){
      var YM=${raw(JSON.stringify(ym))}, VER=${raw(JSON.stringify(ver))}, READY=${pngReady ? 'true' : 'false'}, W=${CAL_W}, H=${CAL_H};
      // ① 배경 이미지: 브라우저에서 1050×1485 로 꽉 차게 잘라 JPEG(약 수백 KB)로 줄인 뒤 폼에 실어 보낸다
      var file=document.getElementById('scBgFile'), data=document.getElementById('scBgData'), msg=document.getElementById('scBgMsg'), thumb=document.getElementById('scBgThumb');
      file.addEventListener('change',function(){
        var f=file.files&&file.files[0]; if(!f) return;
        msg.textContent='이미지 준비 중…';
        var url=URL.createObjectURL(f), im=new Image();
        im.onload=function(){
          var cv=document.createElement('canvas'); cv.width=W; cv.height=H;
          var g=cv.getContext('2d'), sc=Math.max(W/im.naturalWidth,H/im.naturalHeight), dw=im.naturalWidth*sc, dh=im.naturalHeight*sc;
          g.fillStyle='#fffeee'; g.fillRect(0,0,W,H); g.drawImage(im,(W-dw)/2,(H-dh)/2,dw,dh);
          var q=.84, out=cv.toDataURL('image/jpeg',q);
          while(out.length>1400000&&q>.5){ q-=.08; out=cv.toDataURL('image/jpeg',q); }
          data.value=out; thumb.style.backgroundImage='url('+out+')';
          msg.textContent='새 배경 준비됨 ('+Math.round(out.length*0.75/1024)+'KB) — 저장을 누르면 반영됩니다.';
          URL.revokeObjectURL(url);
        };
        im.onerror=function(){ msg.textContent='이미지를 읽지 못했습니다. JPG·PNG 파일을 골라 주세요.'; };
        im.src=url;
      });
      // ② PNG: 저장된 SVG(배경·로고 포함)를 캔버스로 그려 PNG 로 올린다
      // .btn 의 display 가 hidden 속성을 덮어써 PNG 가 만들어지기 전에도 내려받기 버튼이 보였고, 게다가 app.js 의 페이지 전환
      // 스크립트가 같은 사이트 링크를 모두 가로채 0.26초 뒤 그 주소로 이동시켜, 누르면 '아직 만들어지지 않았습니다' 글자 화면으로
      // 넘어갔다(2026-11-10 원장 제보). 두 링크에 download 속성을 달아 전환 스크립트가 건너뛰게 했다. 이제는 화면을 떠나지 않고 내려받는다: 준비 전이면 다 만든 뒤 자동으로 내려받고,
      // 실패하면 PNG 를 한 번 다시 만들어 이어서 받는다. 오류는 관리자 화면 안에 글로 보여 준다.
      var st=document.getElementById('scPngSt'), dl=document.getElementById('scPngDl'), btn=document.getElementById('scPngMake');
      var ready=READY, wantDl=false, retried=false;
      function download(){
        st.textContent='PNG 내려받는 중…';
        fetch(dl.getAttribute('href'),{credentials:'same-origin',cache:'no-store'})
          .then(function(r){ if(!r.ok) throw new Error('not ready'); return r.blob(); })
          .then(function(b){
            var u=URL.createObjectURL(b), a=document.createElement('a');
            a.href=u; a.download='allcaredc-schedule-'+YM+'.png'; document.body.appendChild(a); a.click(); a.remove();
            setTimeout(function(){ URL.revokeObjectURL(u); },5000);
            st.textContent='PNG 준비됨 — 내려받았습니다 ('+Math.round(b.size/1024)+'KB)';
          })
          .catch(function(){
            if(!retried){ retried=true; ready=false; wantDl=true; dl.classList.add('is-wait'); makePng(); }
            else st.textContent='PNG를 내려받지 못했습니다. ‘PNG 다시 만들기’를 누른 뒤 다시 시도해 주세요.';
          });
      }
      dl.addEventListener('click',function(e){
        e.preventDefault();
        if(ready) return download();
        wantDl=true; st.textContent='PNG 만드는 중… 다 되면 바로 내려받습니다.';
      });
      function makePng(){
        st.textContent='PNG 만드는 중…'; btn.disabled=true;
        var im=new Image();
        im.onload=function(){
          var cv=document.createElement('canvas'); cv.width=W; cv.height=H;
          cv.getContext('2d').drawImage(im,0,0,W,H);
          cv.toBlob(function(b){
            if(!b){ st.textContent='PNG를 만들지 못했습니다. 다른 브라우저(크롬)로 다시 시도해 주세요.'; btn.disabled=false; return; }
            fetch('/admin/schedule/png?ym='+YM+'&v='+VER,{method:'POST',headers:{'Content-Type':'image/png'},body:b,credentials:'same-origin'})
              .then(function(r){return r.json()}).then(function(j){
                btn.disabled=false;
                if(j.ok){ ready=true; dl.classList.remove('is-wait'); st.textContent='PNG 준비됨 ('+Math.round(b.size/1024)+'KB)'; if(wantDl){ wantDl=false; download(); } }
                else st.textContent='PNG 저장 실패: '+(j.error||'');
              }).catch(function(){ btn.disabled=false; st.textContent='PNG 저장 실패 — 네트워크를 확인해 주세요.'; });
          },'image/png');
        };
        im.onerror=function(){ btn.disabled=false; st.textContent='달력 이미지를 읽지 못했습니다.'; };
        im.src='/schedule/'+YM+'.svg?v='+VER+'&r='+Date.now();
      }
      btn.addEventListener('click',makePng);
      if(!READY) makePng();
    })();
    </script>
  `)
}
