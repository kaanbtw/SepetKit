/*
Adapted from Rare UI HookSidebar: https://rareui.com/components/hooksidebar
MIT + Commons Clause License Condition v1.0 + Attribution
Copyright (c) 2026 Swami Malode

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, and distribute the Software as part of an
application, website, or product, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

Attribution Requirement
Any project that ships any part of the Software must credit Rare UI with a
visible link to https://rareui.com, placed where a visitor or user can find it,
such as a site footer, an about page, a credits screen or a README. The credit
and the copyright notice above must not be removed from the source you copied.

Commons Clause Restriction
You may use this Software, including for any commercial purpose, so long as you
do not sell, sublicense, or redistribute the components themselves, whether
alone, in a bundle, or as a ported version.

No Warranty
THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { useEffect, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';

const CORNER = 6;
const DASH = 'repeating-linear-gradient(to top, transparent 0 2px, currentColor 2px 4px)';
type HookState = 'active' | 'hovered' | 'passive';

function Rail({ from, y, state, stemState }: { from: number; y: number | null; state: HookState; stemState: HookState }) {
  const reduced = useReducedMotion();
  const travel = reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 34, mass: 0.7 } satisfies Parameters<typeof motion.span>[0]['transition'];
  return <motion.span aria-hidden="true" initial={false} animate={{ opacity: y !== null ? 1 : 0 }} transition={{ duration: reduced ? 0 : 0.2 }} className="hook-sidebar-rail" data-state={state} data-stem-state={stemState}>
    <motion.span initial={false} animate={{ top: from, height: Math.max(0, (y ?? 0) - CORNER - from) }} transition={travel} style={{ backgroundImage: DASH }} className="hook-sidebar-stem" />
    <motion.span initial={false} animate={{ top: (y ?? 0) - CORNER }} transition={travel} className="hook-sidebar-corner" />
  </motion.span>;
}

export function HookSidebar({ items, value, onChange, label }: { items: readonly { label: string; disabled: boolean }[]; value: number; onChange: (index: number) => void; label: string }) {
  const listRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [centers, setCenters] = useState<number[]>([]);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [pointerInside, setPointerInside] = useState(false);
  const [focusInside, setFocusInside] = useState(false);
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => setCenters(itemRefs.current.map(el => el ? el.offsetTop + el.offsetHeight / 2 : 0));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [items.length]);
  const highlightedIndex = (pointerInside || focusInside) ? hoverIndex : null;
  return <nav aria-label={label} className="hook-sidebar">
    <div ref={listRef} className="hook-sidebar-list" onMouseLeave={() => setPointerInside(false)}>
      {items.map((item, index) => <Rail key={item.label} from={index === 0 ? 0 : centers[index - 1] ?? 0} y={centers[index] ?? null} state={index === value ? 'active' : highlightedIndex === index ? 'hovered' : 'passive'} stemState={index === value ? 'active' : highlightedIndex !== null && index <= highlightedIndex ? 'hovered' : 'passive'} />)}
      {items.map((item, index) => <button key={item.label} ref={el => { itemRefs.current[index] = el; }} type="button" disabled={item.disabled} className="hook-sidebar-item" aria-current={index === value ? 'page' : undefined} onMouseEnter={() => { setHoverIndex(index); setPointerInside(true); }} onFocus={() => { setHoverIndex(index); setFocusInside(true); }} onBlur={() => setFocusInside(false)} onClick={() => onChange(index)}>{item.label}</button>)}
    </div>
  </nav>;
}
