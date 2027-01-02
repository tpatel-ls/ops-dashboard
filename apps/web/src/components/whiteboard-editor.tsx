'use client';

import dynamic from 'next/dynamic';
import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { getDb } from '@ops-dashboard/core';
import { availableWhiteboard, saveWhiteboard } from '@/lib/whiteboards';
import { latestSingleFlight } from '@/lib/trailing-single-flight';
import { LoadingStatus } from './loading-status';

const OpsCanvas = dynamic(() => import('@ops-dashboard/whiteboard').then((m) => m.OpsCanvas), {
  ssr: false,
  loading: () => (
    <LoadingStatus label="Loading canvas">
      <div className="surface dot-grid text-muted-foreground flex h-[70vh] items-center justify-center text-sm">
        Loading canvas...
      </div>
    </LoadingStatus>
  ),
});

export function WhiteboardEditor({ id }: { id: string }) {
  const board = useLiveQuery(
    async () => availableWhiteboard(await getDb().whiteboards.get(id)),
    [id],
  );
  const saveSnapshot = useMemo(
    () => latestSingleFlight((document: unknown) => saveWhiteboard(id, document)),
    [id],
  );
  // The catch below used to be silent. A later change does retry, but a user
  // who stops editing after a failed save (a full storage quota, say) was never
  // told the board on screen is not the one on disk.
  const [saveFailed, setSaveFailed] = useState(false);
  // The canvas shows an empty board when the stored one cannot be loaded and
  // then never saves, so the drawing on disk survives. Without this notice the
  // user would draw on a board that silently goes nowhere.
  const [loadFailed, setLoadFailed] = useState(false);

  if (board === undefined) {
    return (
      <LoadingStatus label="Loading whiteboard">
        <div className="surface text-muted-foreground flex h-[70vh] items-center justify-center text-sm">
          Loading...
        </div>
      </LoadingStatus>
    );
  }

  if (!board) {
    return (
      <div className="surface text-muted-foreground flex h-[70vh] items-center justify-center text-sm">
        Whiteboard not found.
      </div>
    );
  }

  return (
    <>
      {/* The page heading is "Whiteboard" on every board, so an open board did
          not say which one it was. */}
      <h2 className="mb-2 text-sm font-semibold wrap-anywhere">{board.name}</h2>
      {/* Above the canvas, not over it, so it never covers the tldraw menus. */}
      {loadFailed ? (
        <p
          role="alert"
          className="bg-destructive/10 text-destructive border-destructive/30 mb-2 rounded-md border px-3 py-2 text-xs"
        >
          This whiteboard could not be opened on this device, so changes here will not be saved. It
          may have been saved by a newer version of the app: reload to update, then open it again.
        </p>
      ) : saveFailed ? (
        <p
          role="alert"
          className="bg-destructive/10 text-destructive border-destructive/30 mb-2 rounded-md border px-3 py-2 text-xs"
        >
          Could not save the latest whiteboard changes. Your next edit will try again.
        </p>
      ) : null}
      <div className="surface relative h-[calc(100vh-208px)] overflow-hidden">
        <OpsCanvas
          initialDocument={board.document}
          onLoadError={() => setLoadFailed(true)}
          onSnapshot={(doc) => {
            void saveSnapshot(doc).then(
              () => setSaveFailed(false),
              // A later canvas change retries with the latest full snapshot.
              () => setSaveFailed(true),
            );
          }}
        />
      </div>
    </>
  );
}
