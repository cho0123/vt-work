// 미결제 내역 출력 — 보관용 PDF.
//
// 용도는 '지금 미결제가 얼마나 남아 있는지' 를 종이·PDF 로 남기는 것이다.
// 학생과 같이 보는 수강 내역서(studentRecordDoc.js)와 달리 **전체 학생을 한 장에** 모은다.
//
// 금액은 화면(학생관리 미결제 칩·전체 내역 줄·정산탭 미수금)과 **같은 값**을 받아 쓴다.
// 이 파일은 계산을 하지 않는다 — 넘겨받은 금액을 그대로 찍는다.
//
// 저장 방식은 수강 내역서·정산서와 같다 — 안 보이는 iframe 에서 인쇄 창을 띄운다.
// 파일명은 브라우저가 '최상위 문서'의 제목에서 가져가므로(iframe 의 title 이 아님),
// 인쇄하는 동안만 탭 제목을 바꾸고 되돌린다.
//
// ⚠️ 연락처·계좌 등 개인정보는 넣지 않는다. 이름·청구일·금액만 적는다.

const esc = (s) =>
    String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

/** 5,250,000 — 보관용 문서라 만원 줄임말을 쓰지 않고 원 단위로 전부 적는다. */
const won = (n) => Number(n || 0).toLocaleString('ko-KR');

/**
 * 청구 후 경과일 표기. 재등록 '예정일' 은 앞날일 수 있어 그쪽도 함께 다룬다.
 * @param days 오늘 - 청구일 (일). 음수면 아직 오지 않은 예정일이다.
 */
function passedLabel(days) {
    const d = Number(days);
    if (!Number.isFinite(d)) return '-';
    if (d > 0) return `${d}일`;
    if (d === 0) return '당일';
    return `${-d}일 후`;
}

/** 30일 이상 지난 청구는 흑백에서도 눈에 띄게 굵게 쓴다. */
const ageClass = (days) => (Number(days) >= 30 ? ' class="old"' : '');

/**
 * 미결제 내역 문서 HTML.
 *
 * @param p.students   [{ name, items: [{ targetDate, cycle, amount, daysPassed }], subtotal }]
 *                     — 가장 오래된 미결제가 있는 학생부터 정렬된 상태로 받는다.
 * @param p.issueDate  발행일 'YYYY-MM-DD'
 * @param p.fileName   인쇄 창 파일명 겸 문서 제목
 */
export function buildUnpaidListHtml(p) {
    const students = p.students || [];
    const itemCount = students.reduce((a, s) => a + (s.items || []).length, 0);
    const total = students.reduce((a, s) => a + Number(s.subtotal || 0), 0);

    const groups = students
        .map((s) => {
            const rows = (s.items || [])
                .map(
                    (it) => `
        <tr>
          <td class="c">${esc(it.targetDate || '-')}</td>
          <td class="cyc">${esc(it.cycle || '-')}</td>
          <td class="num">${won(it.amount)}</td>
          <td class="c"${ageClass(it.daysPassed)}>${esc(passedLabel(it.daysPassed))}</td>
        </tr>`
                )
                .join('');
            return `
      <tbody class="stu">
        <tr class="name"><th colspan="4">${esc(s.name)} <span class="cnt">(${(s.items || []).length}건)</span></th></tr>
        ${rows}
        <tr class="sub"><td colspan="2">소계</td><td class="num">${won(s.subtotal)}</td><td></td></tr>
      </tbody>`;
        })
        .join('');

    const body = students.length
        ? `
    <table>
      <thead>
        <tr><th class="w1">청구일</th><th class="w2">회차 · 사이클</th><th class="w3">금액(원)</th><th class="w4">경과</th></tr>
      </thead>
      ${groups}
    </table>
    <div class="total">
      미결제 학생 <b>${students.length}명</b> · 청구 <b>${itemCount}건</b> · 합계 <b>${won(total)}원</b>
    </div>`
        : `<div class="none">미결제 내역이 없습니다.</div>`;

    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${esc(p.fileName)}</title>
<style>
  @page { size: A4 portrait; margin: 15mm; }
  body { font-family: '맑은 고딕','Malgun Gothic',sans-serif; color:#000; font-size:10pt; line-height:1.45; }
  h1 { font-size:16pt; margin:0 0 2px; letter-spacing:-0.5px; }
  .sub { font-size:9.5pt; color:#444; border-bottom:2px solid #000; padding-bottom:6px; margin-bottom:10px; }
  table { width:100%; border-collapse:collapse; }
  th, td { border:1px solid #999; padding:4px 6px; }
  thead th { background:#eee; font-size:9pt; font-weight:bold; text-align:center;
             display:table-cell; }
  /* 페이지가 넘어가도 머리줄을 반복한다 */
  thead { display: table-header-group; }
  tbody.stu { break-inside: avoid; page-break-inside: avoid; }
  tr.name th { background:#f6f6f6; text-align:left; font-size:10.5pt; font-weight:bold; }
  tr.name .cnt { font-weight:normal; font-size:9pt; color:#555; }
  tr.sub td { font-weight:bold; background:#fcfcfc; }
  td.c { text-align:center; }
  td.cyc { text-align:center; font-size:9pt; color:#333; }
  td.num { text-align:right; font-variant-numeric: tabular-nums; }
  td.old { font-weight:bold; }
  .w1 { width:20%; } .w2 { width:28%; } .w3 { width:30%; } .w4 { width:22%; }
  .total { margin-top:12px; padding:8px 10px; border:2px solid #000; font-size:11.5pt; text-align:right; }
  .none { margin-top:20px; font-size:11pt; }
  .foot { margin-top:14px; color:#666; font-size:8.5pt; text-align:right; }
</style>
</head>
<body>
  <h1>미결제 내역</h1>
  <div class="sub">발행일 ${esc(p.issueDate)} · 보이스튜닝</div>
  ${body}
  <div class="foot">금액은 앱 화면(학생관리·정산관리)에 표시되는 값과 같습니다.</div>
</body>
</html>`;
}

/** 미결제 내역 PDF 저장 — 브라우저 인쇄 창을 띄운다(대상에서 'PDF로 저장'). */
export function printUnpaidListPdf(p) {
    const fileName = `미결제 내역_${p.issueDate}`;
    const html = buildUnpaidListHtml({ ...p, fileName });

    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden;';
    document.body.appendChild(iframe);

    const prevTitle = document.title;
    document.title = fileName;

    let done = false;
    const cleanup = () => {
        if (done) return;
        done = true;
        document.title = prevTitle;
        setTimeout(() => iframe.remove(), 1000);
    };

    iframe.onload = () => {
        try {
            const win = iframe.contentWindow;
            win.focus();
            win.onafterprint = cleanup;
            win.print();
            setTimeout(cleanup, 60_000);
        } catch (e) {
            console.error('미결제 내역 인쇄 실패:', e);
            alert('인쇄 창을 열지 못했습니다.');
            cleanup();
        }
    };

    iframe.srcdoc = html;
}
