import { Suspense } from 'react';
import { Notepad } from '@/components/notepad';
import { LoadingStatus } from '@/components/loading-status';

export const metadata = { title: 'Notepad · Taskify' };

export default function NotepadPage() {
  return (
    <Suspense
      fallback={
        <LoadingStatus label="Loading notepad">
          <div className="mx-auto flex h-full w-full max-w-[1360px] flex-col gap-5 p-4 md:p-7">
            <div className="os-panel h-32 animate-pulse rounded-[22px]" />
            <div className="surface-flat h-56 animate-pulse" />
          </div>
        </LoadingStatus>
      }
    >
      <Notepad />
    </Suspense>
  );
}
