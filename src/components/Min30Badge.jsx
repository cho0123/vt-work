/**
 * 30분 수업을 나타내는 동그란 "30" 배지.
 *
 * 예전에는 시계 아이콘(FaClock)을 썼는데, 같은 화면에서 '보강 예정' 도 시계를 쓰고 있어
 * 뜻이 겹쳤다. 숫자 30 을 그대로 보여 주는 쪽이 직관적이라 바꿨다.
 *
 * ⚠️ 칸 왼쪽의 분홍 사각 배지는 '시작 시간이 :30' 이라는 뜻으로 이것과 다른 것이다.
 *    그래서 모양(원형)·색(청록)을 둘 다 다르게 뒀다. 색은 index.css 의 :root 변수에 있다.
 *
 * 표시 전용이다 — 회차·금액 계산과는 무관하다.
 */
export default function Min30Badge({ className = '', title = '30분 수업' }) {
    return (
        <span
            title={title}
            className={`ml-1 inline-flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full border border-[var(--vt-min30-border)] bg-[var(--vt-min30-bg)] text-[8px] font-bold leading-none text-[color:var(--vt-min30-fg)] ${className}`}
        >
            30
        </span>
    );
}
