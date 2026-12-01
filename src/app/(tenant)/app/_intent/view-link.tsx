'use client';

import type { ViewLink } from '@/domain/intents';

export function viewLinkLabel(_link: Pick<ViewLink, 'name'>): string {
  throw new Error('not implemented');
}

export function ViewLinkView(_props: { link: ViewLink; onLeave: () => void; onReport: () => void }): never {
  throw new Error('not implemented');
}
