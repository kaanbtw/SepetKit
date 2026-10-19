import { Dropdown } from '@heroui/react';
import { HugeiconsIcon } from '@hugeicons/react';
import { ArrowDown01Icon, PackageIcon } from '@hugeicons/core-free-icons';
import type { MerchantView } from '@sepetkit/contracts/merchant';

export function StoreSwitcher({ stores, selected, disabled, compact = false, onSelect, onCreate }: { stores: readonly MerchantView[]; selected: string; disabled: boolean; compact?: boolean; onSelect: (id: string) => void; onCreate: () => void }) {
  const name = stores.find(store => store.id === selected)?.name ?? 'Mağaza seç';
  return <div className="dashboard-store-switcher"><Dropdown><Dropdown.Trigger className="dashboard-store-trigger" isDisabled={disabled} aria-label={`Mağaza seç: ${name}`} data-compact={compact}>
    <HugeiconsIcon icon={PackageIcon} size={18} aria-hidden="true" /><span className="merchant-store-switcher-label" title={name}>{name}</span><HugeiconsIcon className="merchant-store-switcher-chevron" icon={ArrowDown01Icon} size={14} aria-hidden="true" />
  </Dropdown.Trigger><Dropdown.Popover className="merchant-store-popover" placement="bottom start"><Dropdown.Menu aria-label="Mağazalar">
    <Dropdown.Section aria-label="Mağazalar">{stores.map(store => <Dropdown.Item key={store.id} id={store.id} textValue={store.name} aria-label={`${store.name}${store.id === selected ? ', seçili mağaza' : ''}`} onAction={() => onSelect(store.id)}><span className="merchant-store-menu-label">{store.name}</span>{store.id === selected && <span aria-hidden="true">✓</span>}</Dropdown.Item>)}</Dropdown.Section>
    <Dropdown.Section aria-label="Mağaza işlemleri"><Dropdown.Item id="create-store" textValue="Yeni mağaza" onAction={onCreate}>Yeni mağaza</Dropdown.Item></Dropdown.Section>
  </Dropdown.Menu></Dropdown.Popover></Dropdown></div>;
}
