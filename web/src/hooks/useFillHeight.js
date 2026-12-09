// 달력처럼 화면 아래 끝까지 채워야 하는 영역의 높이를 계산한다.
// 영역의 위쪽 위치와 그 아래 남는 내용(범례·여백)의 높이를 재서, 창 높이에서 뺀 값을 돌려준다.
// 창 크기·글씨 크기·필터 줄 높이가 바뀌면 다시 계산한다.
import { useLayoutEffect, useRef, useState } from 'react';

export default function useFillHeight(min = 420, deps = []) {
  const ref = useRef(null);
  const [h, setH] = useState(null);
  const [unit, setUnit] = useState(null); // 칸 안 항목 한 줄 높이·날짜 줄 높이 (글씨 크기에 따라 달라짐)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) { setH(null); return; }
    let raf = 0;
    const measure = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        if (!el.isConnected) return;
        const r = el.getBoundingClientRect();
        const top = r.top + window.scrollY;
        // 영역 바로 아래 범례 줄과 페이지 아래 여백(16px)만큼 남긴다
        const next0 = el.nextElementSibling;
        const below = (next0 ? next0.offsetHeight + 6 : 0) + 16;
        const next = Math.max(min, Math.floor(window.innerHeight - top - below));
        setH(prev => (prev != null && Math.abs(prev - next) < 2 ? prev : next));
        const it = el.querySelector('.sev.compact, .ev'), num = el.querySelector('.day .num');
        if (it && num) {
          const u = { item: it.offsetHeight + 3, head: num.offsetHeight + 10 };
          setUnit(prev => (prev && prev.item === u.item && prev.head === u.head ? prev : u));
        }
      });
    };
    measure();
    window.addEventListener('resize', measure); window.addEventListener('font-scale', measure);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    // 위쪽 내용(제목·탭·도구 줄)의 높이 변화도 반영
    if (ro) { ro.observe(document.body); if (el.parentElement) ro.observe(el.parentElement); }
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', measure); window.removeEventListener('font-scale', measure); ro?.disconnect(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return [ref, h, unit];
}

// 월 달력 칸 하나에 몇 개의 항목이 들어가는지: 칸 높이에서 날짜 숫자 줄을 빼고 항목 높이로 나눈다
// 항목이 넘치면 마지막 한 줄은 '+N건' 자리로 남긴다
export function cellLimit(cellH, unit) {
  const fs = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fs')) || 1;
  const item = unit?.item || Math.round(28 * fs), head = unit?.head || 38;
  const fit = cellH ? Math.max(1, Math.floor((cellH - head) / item)) : 4;
  return total => (total > fit ? Math.max(0, fit - 1) : total);
}
