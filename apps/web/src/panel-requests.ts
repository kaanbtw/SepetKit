import { createElement, useEffect, useSyncExternalStore } from "react";
import type { ComponentType } from "react";
import type { ActivityCategory } from "@sepetkit/contracts/activity";
import { storePath } from "./ui/remote";
import { Loading } from "./ui/loading";

export type OrdersFilter = '' | 'pending' | 'paid' | 'failed' | 'expired' | 'awaiting_fulfillment';

export function initialOrdersMode(filter: OrdersFilter): 'live' | '' {
  return filter === 'paid' || filter === 'awaiting_fulfillment' ? 'live' : '';
}

export function productsPath(merchantId: string, { search = '', sort = 'name', cursor = '' }: { search?: string; sort?: string; cursor?: string } = {}): string {
  const params = new URLSearchParams({ channel: 'draft', limit: '25', q: search, sort, cursor });
  return storePath(merchantId, `/products?${params}`);
}

export function ordersPath(merchantId: string, { search = '', status = '', mode = '', cursor = '', from = '', to = '' }: { search?: string; status?: string; mode?: string; cursor?: string; from?: string; to?: string } = {}): string {
  const params = new URLSearchParams({ limit: '25', q: search, status, mode, cursor });
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  return storePath(merchantId, `/orders?${params}`);
}

export function activitiesPath(merchantId: string, { category = '', cursor = '' }: { category?: ActivityCategory | ''; cursor?: string } = {}): string {
  const params = new URLSearchParams({ limit: '25' });
  if (category) params.set('category', category);
  if (cursor) params.set('cursor', cursor);
  return storePath(merchantId, `/activities?${params}`);
}

export function teamPath(merchantId: string): string { return storePath(merchantId, "/team"); }

type PanelModuleState<Module> = { kind: 'loading' } | { kind: 'ready'; module: Module } | { kind: 'error'; error: unknown };

export function createPanelModule<Module extends object>(importModule: () => Promise<Module>) {
  let state: PanelModuleState<Module> = { kind: 'loading' };
  let pending: Promise<Module> | undefined;
  const subscribers = new Set<() => void>();
  const getSnapshot = () => state;
  const subscribe = (notify: () => void) => {
    subscribers.add(notify);
    return () => { subscribers.delete(notify); };
  };
  function load(): Promise<Module> {
    return pending ??= importModule().then(module => {
      state = { kind: 'ready', module };
      for (const notify of subscribers) notify();
      return module;
    }, error => {
      state = { kind: 'error', error };
      for (const notify of subscribers) notify();
      throw error;
    });
  }
  return {
    load,
    component<Props extends object>(select: (module: Module) => ComponentType<Props>): ComponentType<Props> {
      return function Panel(props: Props) {
        const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
        useEffect(() => { void load().catch(() => {}); }, []);
        switch (snapshot.kind) {
          case 'loading': return createElement(Loading);
          case 'ready': return createElement(select(snapshot.module), props);
          case 'error': throw snapshot.error;
        }
      };
    },
  };
}
