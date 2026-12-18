'use client';

import { Suspense } from 'react';
import { ChatShell } from '@/components/chat/chat-shell';
import { usePageTitle } from '@/lib/use-page-title';

export default function ChatPage() {
  usePageTitle('Chat');
  return (
    <Suspense fallback={<div className="bg-card min-h-[calc(100svh-6rem)] animate-pulse rounded-lg border" />}>
      <ChatShell />
    </Suspense>
  );
}
