/*
Adapted from Arc Dropdown Menu: https://uiarc.dev/components/dropdown-menu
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
import { useRef, useState, type CSSProperties, type FocusEvent } from 'react';
import { Dropdown, Tooltip } from '@heroui/react';
import { HugeiconsIcon } from '@hugeicons/react';
import { Add01Icon, ArrowDown01Icon, PackageIcon, Tick02Icon } from '@hugeicons/core-free-icons';
import type { MerchantView } from '@sepetkit/contracts/merchant';

export function StoreSwitcher({ stores, selected, disabled, compact = false, onSelect, onCreate, allowCreate = true }: { stores: readonly MerchantView[]; selected: string; disabled: boolean; compact?: boolean; onSelect: (id: string) => void; onCreate: () => void; allowCreate?: boolean }) {
  const pointer = useRef(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<{ top: number; height: number; glide: boolean } | null>(null);
  function highlightItem(root: HTMLElement, target: EventTarget | null) {
    const item = target instanceof HTMLElement ? target.closest<HTMLElement>('[role="menuitem"]') : null;
    if (!item) { setHighlight(null); return; }
    let top = 0;
    for (let node: HTMLElement | null = item; node && node !== root; node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null) top += node.offsetTop;
    const height = item.offsetHeight;
    setHighlight(current => {
      const glide = pointer.current && current !== null;
      return current?.top === top && current.height === height && current.glide === glide ? current : { top, height, glide };
    });
  }
  function focusItem(event: FocusEvent<Element>) {
    if (menuRef.current) highlightItem(menuRef.current, event.currentTarget);
  }
  const store = stores.find(store => store.id === selected);
  const name = store?.name ?? 'Mağaza seç';
  const publicationLabel = !store ? 'Mağaza seç' : store.status === 'live'
    ? store.draftRevision > store.liveRevision ? 'Yayında · Değişiklikler bekliyor' : 'Yayında'
    : 'Yayında değil · Taslak';
  const menuStyle = {
    position: 'relative',
    '--store-highlight-top': `${highlight?.top ?? 0}px`,
    '--store-highlight-height': `${highlight?.height ?? 0}px`,
    '--store-highlight-opacity': highlight ? 1 : 0,
  } satisfies CSSProperties & Record<`--store-highlight-${string}`, string | number>;
  return <div className="dashboard-store-switcher"><Dropdown onOpenChange={() => { pointer.current = false; setHighlight(null); }}><Tooltip><Tooltip.Trigger className="merchant-store-status-trigger" role="presentation" tabIndex={-1}><Dropdown.Trigger className="dashboard-store-trigger" isDisabled={disabled} aria-label={`Mağaza seç: ${name}${store ? `, ${publicationLabel}` : ''}`} data-compact={compact}>
    <HugeiconsIcon icon={PackageIcon} size={18} aria-hidden="true" /><span className="merchant-store-switcher-label" title={name}>{name}</span>{store && <span className="merchant-store-publication-dot" data-live={store.status === 'live'} aria-hidden="true" />}<HugeiconsIcon className="merchant-store-switcher-chevron" icon={ArrowDown01Icon} size={14} aria-hidden="true" />
  </Dropdown.Trigger></Tooltip.Trigger><Tooltip.Content placement={compact ? 'right' : 'top'}>{publicationLabel}</Tooltip.Content></Tooltip><Dropdown.Popover className="merchant-store-popover" placement="top start" offset={8} containerPadding={12}><div onKeyDownCapture={() => { pointer.current = false; }}>
    <Dropdown.Menu ref={menuRef} aria-label="Mağazalar" style={menuStyle} data-highlight-glide={highlight?.glide || undefined} onPointerMoveCapture={event => { if (event.pointerType !== 'touch') { pointer.current = true; highlightItem(event.currentTarget, event.target); } }} onPointerLeave={() => setHighlight(null)}>
    <Dropdown.Section aria-label="Mağazalar">{stores.map((store, index) => <Dropdown.Item key={store.id} id={store.id} textValue={store.name} aria-label={`${store.name}${store.id === selected ? ', seçili mağaza' : ''}`} style={{ animationDelay: `${Math.min(index, 4) * 35}ms` }} onFocus={focusItem} onAction={() => onSelect(store.id)}><HugeiconsIcon icon={PackageIcon} size={18} aria-hidden="true" /><span className="merchant-store-menu-label">{store.name}</span>{store.id === selected && <HugeiconsIcon className="merchant-store-selected" icon={Tick02Icon} size={16} aria-hidden="true" />}</Dropdown.Item>)}</Dropdown.Section>
    {allowCreate && <Dropdown.Section aria-label="Mağaza işlemleri" className="merchant-store-actions"><Dropdown.Item id="create-store" textValue="Yeni mağaza" style={{ animationDelay: `${Math.min(stores.length, 4) * 35}ms` }} onFocus={focusItem} onAction={onCreate}><HugeiconsIcon icon={Add01Icon} size={18} aria-hidden="true" /><span className="merchant-store-menu-label">Yeni mağaza</span></Dropdown.Item></Dropdown.Section>}
  </Dropdown.Menu></div></Dropdown.Popover></Dropdown></div>;
}
