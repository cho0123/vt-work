/*
 * 30분 수업 표시.
 *
 * 색은 src/index.css 의 `--vt-min30-*` 한 곳에서 정한다.
 * 칸 왼쪽의 '시작 시간 30분' 배지(분홍 사각)와 한눈에 구분되도록 청록 원형을 쓴다.
 *
 *  cell — 스케쥴 화면, 학생 이름 뒤
 *  mini — 전체 히스토리·출석부 칸의 왼쪽 위 모서리 (날짜·R번호를 안 가린다)
 */
const VARIANTS = {
    cell: 'ml-1 h-[14px] w-[14px] text-[8px]',
    mini: 'absolute top-0 left-0 h-[12px] w-[12px] text-[7px]',
};

export default function Min30Badge({ variant = 'cell', className = '', title = '30분 수업' }) {
    return (
        <span
            title={title}
            className={`${VARIANTS[variant] || VARIANTS.cell} inline-flex shrink-0 items-center justify-center rounded-full border border-[var(--vt-min30-border)] bg-[var(--vt-min30-bg)] font-bold leading-none text-[color:var(--vt-min30-fg)] ${className}`}
        >
            30
        </span>
    );
}

/*
 * 마스터 30분 — 보컬30(청록 원형)과 구분되게 모서리 글자로만 표시한다.
 * 칸 배경의 사선(반값 수업 표시)은 그대로 둔다.
 */
export function Master30Mark({ title = '마스터 30분 수업' }) {
    return (
        <span
            title={title}
            className="absolute top-0 left-0 rounded-br-sm bg-black/20 px-0.5 text-[6px] font-extrabold leading-none text-gray-800"
        >
            30
        </span>
    );
}
