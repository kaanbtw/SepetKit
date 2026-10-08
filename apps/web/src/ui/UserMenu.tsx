/*
Adapted from Arc User Menu: https://uiarc.dev/components/user-menu
MIT License
Copyright (c) 2026 Elia Kuratli

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { FocusEvent, KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Variants } from 'motion/react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Logout01Icon, Moon02Icon, Settings01Icon, Sun03Icon } from '@hugeicons/core-free-icons';
import styles from './UserMenu.module.css';

type Theme = 'light' | 'dark';
type Props = {
  name: string;
  email: string;
  avatarSrc: string | null;
  disabled: boolean;
  theme: Theme;
  onThemeChange: (theme: Theme) => void;
  onSettings: () => void;
  onSignOut: () => void;
};
const compactQuery = '(max-width: 639px)';
const subscribeCompact = (change: () => void) => {
  const query = window.matchMedia(compactQuery);
  query.addEventListener('change', change);
  return () => query.removeEventListener('change', change);
};
const panelMotion: Variants = {
  closed: { opacity: 0, scale: .94 },
  open: { opacity: 1, scale: 1, transition: { type: 'spring', visualDuration: .3, bounce: 0 } },
  exit: { opacity: 0, scale: .97, transition: { duration: .12 } },
};
const sheetMotion: Variants = {
  closed: { y: '100%' },
  open: { y: 0, transition: { type: 'spring', visualDuration: .36, bounce: 0 } },
  exit: { y: '100%', transition: { duration: .22 } },
};
const stillMotion: Variants = {
  closed: { opacity: 0 }, open: { opacity: 1, transition: { duration: .12 } }, exit: { opacity: 0, transition: { duration: .12 } },
};
const getStops = (root: HTMLElement | null) => Array.from(root?.querySelectorAll<HTMLElement>('[data-stop]:not(:disabled)') ?? []);
function focusStop(stop: HTMLElement | undefined) {
  const target = stop?.dataset.stop === 'group' ? stop.querySelector<HTMLElement>('[aria-checked="true"]') : stop;
  target?.focus({ preventScroll: true });
}

export function UserMenu({ name, email, avatarSrc, disabled, theme, onThemeChange, onSettings, onSignOut }: Props) {
  const id = useId();
  const reduced = !!useReducedMotion();
  const sheet = useSyncExternalStore(subscribeCompact, () => matchMedia(compactQuery).matches, () => false);
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState<{ top: number; height: number } | null>(null);
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const reason = useRef<'first' | 'last' | 'pointer'>('pointer');
  const typed = useRef({ text: '', timer: 0 });
  const initials = name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toLocaleUpperCase('tr')).join('');

  function close(returnFocus = true) {
    setOpen(false);
    setHighlight(null);
    if (returnFocus) triggerRef.current?.focus({ preventScroll: true });
  }
  useEffect(() => {
    const memory = typed.current;
    return () => window.clearTimeout(memory.timer);
  }, []);
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const stops = getStops(listRef.current);
      if (reason.current === 'first') focusStop(stops[0]);
      else if (reason.current === 'last') focusStop(stops.at(-1));
      else surfaceRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [open, sheet]);
  useLayoutEffect(() => {
    if (!open || sheet) return;
    const place = () => {
      const panel = surfaceRef.current, trigger = triggerRef.current;
      if (!panel || !trigger) return;
      const rect = trigger.getBoundingClientRect();
      const width = panel.offsetWidth, height = panel.offsetHeight;
      const left = Math.min(Math.max(12, rect.right - width), window.innerWidth - width - 12);
      const below = rect.bottom + 8;
      const top = below + height > window.innerHeight - 12 ? Math.max(12, rect.top - 8 - height) : below;
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
      panel.style.transformOrigin = `${Math.min(Math.max(0, rect.left + 20 - left), width)}px ${top < rect.top ? height : 0}px`;
    };
    place();
    const observer = new ResizeObserver(place);
    if (surfaceRef.current) observer.observe(surfaceRef.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, sheet]);
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || surfaceRef.current?.contains(event.target) || triggerRef.current?.contains(event.target)) return;
      setOpen(false); setHighlight(null);
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [open]);
  useEffect(() => {
    if (!open || !sheet) return;
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    return () => { document.documentElement.style.overflow = previous; };
  }, [open, sheet]);

  function onListFocus(event: FocusEvent<HTMLDivElement>) {
    const stop = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-stop]') : null;
    setHighlight(stop ? { top: stop.offsetTop, height: stop.offsetHeight } : null);
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const stops = getStops(listRef.current);
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const current = active?.closest<HTMLElement>('[data-stop]') ?? null;
    const index = current ? stops.indexOf(current) : -1;
    const step = (to: HTMLElement | undefined) => { event.preventDefault(); focusStop(to); };
    switch (event.key) {
      case 'ArrowDown': return step(stops[(index + 1) % stops.length]);
      case 'ArrowUp': return step(stops[index <= 0 ? stops.length - 1 : index - 1]);
      case 'Home': return step(stops[0]);
      case 'End': return step(stops.at(-1));
      case 'Escape': case 'Tab': event.preventDefault(); event.stopPropagation(); return close();
      case 'ArrowLeft': case 'ArrowRight': {
        if (current?.dataset.stop !== 'group') return;
        event.preventDefault();
        const segments = Array.from(current.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'));
        const at = Math.max(0, segments.findIndex(segment => segment.getAttribute('aria-checked') === 'true'));
        const next = segments[(at + (event.key === 'ArrowRight' ? 1 : -1) + segments.length) % segments.length];
        next?.focus({ preventScroll: true }); next?.click(); return;
      }
    }
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || event.key === ' ') return;
    const memory = typed.current;
    window.clearTimeout(memory.timer);
    memory.text += event.key.toLocaleLowerCase('tr');
    memory.timer = window.setTimeout(() => { memory.text = ''; }, 500);
    const ordered = [...stops.slice(index + 1), ...stops.slice(0, index + 1)];
    const match = ordered.find(stop => stop.dataset.label?.toLocaleLowerCase('tr').startsWith(memory.text));
    if (match) step(match);
  }
  const face = <span className={styles.face} aria-hidden="true">{avatarSrc && failedAvatar !== avatarSrc ? <img src={avatarSrc} alt="" decoding="async" draggable={false} onError={() => setFailedAvatar(avatarSrc)} /> : initials}</span>;
  const panel = <AnimatePresence>
    {open && <>
      {sheet && <motion.div className={styles.scrim} aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => close()} />}
      <motion.div key={sheet ? 'sheet' : 'panel'} ref={surfaceRef} id={`${id}-menu`} role="menu" aria-labelledby={`${id}-trigger`} tabIndex={-1}
        className={`${styles.panel} ${sheet ? styles.sheet : ''}`} data-user-menu-sheet={sheet || undefined}
        variants={reduced ? stillMotion : sheet ? sheetMotion : panelMotion} initial="closed" animate="open" exit="exit" onKeyDown={onKeyDown}
        drag={sheet && !reduced ? 'y' : false} dragConstraints={{ top: 0, bottom: 0 }} dragElastic={{ top: .04, bottom: .9 }} dragMomentum={false}
        onDragEnd={(_, info) => { if (info.offset.y > 80 || info.velocity.y > 500) close(); }}>
        {sheet && <span className={styles.handle} aria-hidden="true" />}
        <div className={styles.header}>{face}<div className={styles.identity}><strong>{name}</strong><span title={email}>{email}</span></div></div>
        <div ref={listRef} className={styles.list} onFocus={onListFocus}>
          <motion.span className={styles.highlight} aria-hidden="true" initial={false} animate={highlight ? { y: highlight.top, height: highlight.height, opacity: 1 } : { opacity: 0 }} transition={reduced ? { duration: 0 } : { type: 'spring', visualDuration: .26, bounce: .12 }} />
          <div className={styles.separator} role="separator" />
          <button type="button" role="menuitem" tabIndex={-1} className={styles.item} data-stop="item" data-label="Ayarlar" disabled={disabled}
            onPointerMove={event => { if (event.pointerType !== 'touch') event.currentTarget.focus({ preventScroll: true }); }} onClick={() => { close(); onSettings(); }}>
            <HugeiconsIcon icon={Settings01Icon} size={18} strokeWidth={1.5} aria-hidden="true" />Ayarlar
          </button>
          <div className={styles.row} data-stop="group" data-label="Tema">
            <HugeiconsIcon icon={theme === 'light' ? Sun03Icon : Moon02Icon} size={18} strokeWidth={1.5} aria-hidden="true" /><span>Tema</span>
            <div className={styles.segments} role="group" aria-label="Tema">
              <motion.span className={styles.thumb} aria-hidden="true" initial={false} animate={{ x: theme === 'light' ? 0 : '100%' }} transition={reduced ? { duration: 0 } : { type: 'spring', visualDuration: .26, bounce: .12 }} />
              <button type="button" role="menuitemradio" aria-checked={theme === 'light'} aria-label="Açık tema" title="Açık tema" tabIndex={-1} onClick={() => onThemeChange('light')}><HugeiconsIcon icon={Sun03Icon} size={18} strokeWidth={1.5} aria-hidden="true" /></button>
              <button type="button" role="menuitemradio" aria-checked={theme === 'dark'} aria-label="Koyu tema" title="Koyu tema" tabIndex={-1} onClick={() => onThemeChange('dark')}><HugeiconsIcon icon={Moon02Icon} size={18} strokeWidth={1.5} aria-hidden="true" /></button>
            </div>
          </div>
          <div className={styles.separator} role="separator" />
          <button type="button" role="menuitem" tabIndex={-1} className={styles.item} data-stop="item" data-label="Çıkış Yap" disabled={disabled}
            onPointerMove={event => { if (event.pointerType !== 'touch') event.currentTarget.focus({ preventScroll: true }); }} onClick={() => { close(); onSignOut(); }}>
            <HugeiconsIcon icon={Logout01Icon} size={18} strokeWidth={1.5} aria-hidden="true" />Çıkış Yap
          </button>
        </div>
      </motion.div>
    </>}
  </AnimatePresence>;
  return <div className={styles.root}>
    <button ref={triggerRef} id={`${id}-trigger`} type="button" className={styles.trigger}
      aria-haspopup="menu" aria-expanded={open} aria-controls={open ? `${id}-menu` : undefined} aria-label={`Kullanıcı menüsü, ${name}`}
      onClick={event => { if (open) close(false); else { reason.current = event.detail === 0 ? 'first' : 'pointer'; setOpen(true); } }}
      onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); reason.current = event.key === 'ArrowDown' ? 'first' : 'last'; setOpen(true); } }}>
      {face}
    </button>
    {createPortal(panel, document.body)}
  </div>;
}
