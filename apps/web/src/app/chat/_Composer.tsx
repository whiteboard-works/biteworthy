'use client';

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
} from 'react';
import { forgetPreview, previewFor, uploadAttachment, type Attachment } from '../../lib/chat';

/** A message typed while the assistant was busy. Held here until the
 *  turn it was typed during finishes. */
export interface QueuedMessage {
  id: string;
  /** The conversation it was typed into. `busy` is global, so a turn
   *  running in one chat must not deliver a message meant for another —
   *  A blank chat's messages carry that blank chat's own key until the
   *  chat is created, then its id. */
  conversationId: string | null;
  text: string;
  attachments: Attachment[];
}

interface ComposerProps {
  /** A turn is running or a confirmation is parked, so a send will be
   *  queued rather than delivered. Never disables the input — the whole
   *  point is that the next thought can be typed while this one lands. */
  queueing: boolean;
  queued: QueuedMessage[];
  /** False while a confirmation or question is parked: the server refuses
   *  a message behind one, and "now" must not be a way around the gate. */
  canSendNow: boolean;
  onSend: (text: string, attachments: Attachment[]) => void;
  onCancelQueued: (id: string) => void;
  onSendQueuedNow: (id: string) => void;
}

const ACCEPT = 'image/jpeg,image/png,image/heic,image/heif,image/webp,application/pdf';

/** Only an obvious mismatch is turned away here. The API sniffs the real
 *  type, and browsers often send none (a dragged HEIC) or an odd one
 *  (`image/jpg`) for a file it would take. */
const obviouslyUnusable = (file: File) =>
  file.type !== '' && !file.type.startsWith('image/') && file.type !== 'application/pdf';

const carriesFiles = (types: readonly string[]) => types.includes('Files');

/** A picked file whose upload has not landed yet. */
interface Pending {
  key: number;
  name: string;
  /** The picked file itself, so the tile shows the page before it uploads. */
  preview?: string;
}

const localPreview = (file: File) =>
  file.type.startsWith('image/') && typeof URL.createObjectURL === 'function'
    ? URL.createObjectURL(file)
    : undefined;

const releasePreview = (tile: Pending) => {
  if (tile.preview) URL.revokeObjectURL(tile.preview);
};

export function Composer({
  queueing,
  queued,
  canSendNow,
  onSend,
  onCancelQueued,
  onSendQueuedNow,
}: ComposerProps): ReactElement {
  const [text, setText] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  // Every picked file not yet uploaded, across overlapping batches (a paste
  // can land while a drop is still uploading). Send waits for all of them.
  const [pending, setPending] = useState<Pending[]>([]);
  const uploading = pending.length > 0;
  const nextKey = useRef(0);
  // Keys of tiles taken back with ×: the upload loop skips them, or drops
  // the result if theirs was already under way.
  const canceled = useRef(new Set<number>());
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pendingNow = useRef(pending);
  pendingNow.current = pending;

  // Leaving the page mid-upload: free the picked photos' previews, and
  // mark their uploads canceled so whatever lands is dropped.
  useEffect(
    () => () => {
      for (const tile of pendingNow.current) {
        canceled.current.add(tile.key);
        releasePreview(tile);
      }
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  // dragenter/dragleave fire for every child crossed; the target is up
  // while more have entered than left. Safari leaves relatedTarget null.
  const dragDepth = useRef(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const textarea = useRef<HTMLTextAreaElement>(null);

  // Grows with what is typed, up to max-h-40, then scrolls. A drag handle
  // was the only way to make it taller before, and iOS Safari has none.
  useLayoutEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = 'auto';
    // scrollHeight leaves out the border; border-box sizing counts it.
    el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [text]);

  // A file dropped just past the composer would otherwise open in the
  // tab and take the conversation, and anything queued, with it.
  useEffect(() => {
    const swallow = (event: globalThis.DragEvent) => {
      if (event.dataTransfer && carriesFiles(Array.from(event.dataTransfer.types))) {
        event.preventDefault();
        // Keep the no-drop cursor: outside the composer nothing is taken.
        event.dataTransfer.dropEffect = 'none';
      }
    };
    window.addEventListener('dragover', swallow);
    window.addEventListener('drop', swallow);
    return () => {
      window.removeEventListener('dragover', swallow);
      window.removeEventListener('drop', swallow);
    };
  }, []);

  // Deliberately not gated on whether a turn is running. The input used
  // to go dead for the length of a turn — which is a minute or more of a
  // menu scan — and a thought that arrives during one had nowhere to go
  // but the user's memory. It goes in the queue instead.
  const canSend = !uploading && (text.trim().length > 0 || attachments.length > 0);

  const send = () => {
    if (!canSend) return;
    onSend(text.trim(), attachments);
    setText('');
    setAttachments([]);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  const attach = async (files: FileList | null) => {
    const picked = Array.from(files ?? []);
    // Cleared up front so picking the same file again still fires change.
    if (fileInput.current) fileInput.current.value = '';
    if (picked.length === 0) return;

    const problems: string[] = [];
    const skipped = picked.filter(obviouslyUnusable).map((file) => file.name);
    if (skipped.length > 0) {
      problems.push(`Only photos and PDFs can be attached — skipped ${skipped.join(', ')}.`);
    }
    setError(problems.join(' ') || null);

    const batch = picked
      .filter((file) => !obviouslyUnusable(file))
      .map((file) => ({
        file,
        tile: { key: nextKey.current++, name: file.name, preview: localPreview(file) },
      }));
    if (batch.length === 0) return;
    setPending((current) => [...current, ...batch.map(({ tile }) => tile)]);

    // One at a time, across every drop, paste and pick: each upload
    // shrinks a full-size photo first, and several decoded at once can
    // exceed Safari's canvas memory. Each lands as it finishes, so one
    // bad page does not cost the others.
    const run = async () => {
      for (const { file, tile } of batch) {
        if (canceled.current.delete(tile.key)) continue;
        try {
          const uploaded = await uploadAttachment(file);
          if (canceled.current.has(tile.key)) forgetPreview(uploaded.id);
          else setAttachments((current) => [...current, uploaded]);
        } catch (e) {
          if (!canceled.current.has(tile.key)) {
            problems.push(`${file.name}: ${e instanceof Error ? e.message : 'Upload failed.'}`);
            setError(problems.join(' '));
          }
        } finally {
          // A tile taken back with × was settled then; every other one is
          // settled here, whatever happened, so Send never waits forever.
          if (!canceled.current.delete(tile.key)) settle(tile);
        }
      }
    };
    // run never rejects: each upload's failure is caught above.
    queue.current = queue.current.then(run);
    await queue.current;
  };

  const settle = (tile: Pending) => {
    releasePreview(tile);
    setPending((current) => current.filter((t) => t.key !== tile.key));
  };

  const cancelPending = (tile: Pending) => {
    canceled.current.add(tile.key);
    settle(tile);
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    // The window handler marks drops elsewhere 'none'; this one is taken.
    event.dataTransfer.dropEffect = 'copy';
    event.stopPropagation();
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event.dataTransfer.types)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    void attach(event.dataTransfer.files);
  };

  // A spreadsheet copy carries the cells' text plus a picture of them, and
  // the text is what was meant. A Finder copy carries the file plus its
  // name as text, and the file is what was meant.
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const { files } = event.clipboardData;
    if (files.length === 0) return;
    const pastedText = event.clipboardData.getData('text/plain').trim();
    const names = Array.from(files).map((file) => file.name);
    if (pastedText && !pastedText.split(/\r?\n/).every((line) => names.includes(line.trim()))) {
      return;
    }
    event.preventDefault();
    void attach(files);
  };

  return (
    <div
      data-testid="composer"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className="relative border-t border-zinc-200 bg-white px-bw-4 py-bw-3"
    >
      {dragging ? (
        <div className="pointer-events-none absolute inset-1 z-10 flex items-center justify-center rounded-bw-md border-2 border-dashed border-bite bg-white/90 text-bw-base font-bold text-bite">
          Drop menu photos here
        </div>
      ) : null}
      {/* Cancelable, because "queued" and "sent" are different promises.
          A message that has not left yet is still the user's to take
          back, and the most common reason to want that is the assistant
          answering it on its own while they were typing. */}
      {queued.length > 0 ? (
        <ul className="mb-bw-2 space-y-bw-1" data-testid="queued-messages">
          {queued.map((message) => (
            <li
              key={message.id}
              className="flex items-start gap-bw-2 rounded-bw-md border border-dashed border-zinc-300 px-bw-3 py-bw-1 text-bw-sm text-zinc-500"
            >
              <span aria-hidden="true">⏳</span>
              <span className="min-w-0 flex-1 truncate">
                {message.text || `${message.attachments.length} attachment(s)`}
              </span>
              {canSendNow ? (
                <button
                  type="button"
                  aria-label={`Send queued message now: ${message.text || 'attachments'}`}
                  onClick={() => onSendQueuedNow(message.id)}
                  className="font-bold text-bite hover:underline"
                >
                  Send now
                </button>
              ) : null}
              <button
                type="button"
                aria-label={`Cancel queued message: ${message.text || 'attachments'}`}
                onClick={() => onCancelQueued(message.id)}
                className="text-zinc-400 hover:text-zinc-700"
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {attachments.length > 0 || pending.length > 0 ? (
        // One scrolling row: nine menu pages would otherwise stack up and push
        // the conversation off a phone screen. The top/right padding keeps
        // each tile's × inside the scroll box, which clips overflow.
        <ul
          className="-mx-bw-4 mb-bw-1 flex snap-x scroll-px-bw-4 items-center gap-bw-2 overflow-x-auto px-bw-4 pb-bw-1 pt-bw-1"
          data-testid="attachment-chips"
        >
          {attachments.map((file) => (
            <li key={file.id} className="shrink-0 snap-start">
              <AttachmentChip
                file={file}
                onRemove={() => {
                  forgetPreview(file.id);
                  setAttachments((c) => c.filter((f) => f.id !== file.id));
                }}
              />
            </li>
          ))}
          {pending.map((tile) => (
            <li key={`pending-${tile.key}`} data-pending="" className="shrink-0 snap-start">
              <UploadingTile tile={tile} onCancel={() => cancelPending(tile)} />
            </li>
          ))}
        </ul>
      ) : null}

      {error ? (
        <p role="alert" className="mb-bw-2 text-bw-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex items-end gap-bw-2">
        <label
          className="cursor-pointer rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-sm text-zinc-600 hover:bg-zinc-50"
          title="Attach a menu photo or PDF"
        >
          {uploading ? '…' : '+'}
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            aria-label="Attach a menu photo or PDF"
            onChange={(e) => void attach(e.target.files)}
          />
        </label>

        <textarea
          ref={textarea}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          rows={1}
          aria-label="Message"
          placeholder={
            queueing
              ? 'Type the next one — it will send when this finishes…'
              : 'Ask what you can eat, or add a menu…'
          }
          className="max-h-40 min-h-[42px] flex-1 resize-none rounded-bw-md border border-zinc-300 px-bw-3 py-bw-2 text-bw-base focus:border-bite focus:outline-none"
        />

        <button
          type="button"
          onClick={send}
          disabled={!canSend}
          className="rounded-bw-md bg-bite px-bw-4 py-bw-2 text-bw-base font-bold text-white hover:bg-bite-dark disabled:opacity-40"
        >
          {queueing ? 'Queue' : 'Send'}
        </button>
      </div>
    </div>
  );
}

/** The photo, so a stack of IMG_90xx pages can be told apart before
 *  sending; the name for a PDF, or when the browser cannot draw the photo
 *  (HEIC outside Safari). */
function AttachmentChip({
  file,
  onRemove,
}: {
  file: Attachment;
  onRemove: () => void;
}): ReactElement {
  const [broken, setBroken] = useState(false);
  const src = previewFor(file.id);
  const remove = (
    <button
      type="button"
      aria-label={`Remove ${file.filename}`}
      onClick={onRemove}
      className={
        src && !broken
          ? // A 20px circle, with a hit area big enough for a thumb.
            'absolute -right-bw-1 -top-bw-1 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-700 text-bw-xs leading-none text-white before:absolute before:-inset-bw-2 hover:bg-zinc-900'
          : 'text-zinc-400 hover:text-zinc-700'
      }
    >
      ×
    </button>
  );

  if (src && !broken) {
    return (
      <span className="relative block" title={file.filename}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: URL, nothing to optimize */}
        <img
          src={src}
          alt={file.filename}
          onError={() => setBroken(true)}
          className="h-16 w-16 rounded-bw-md border border-zinc-200 object-cover"
        />
        {remove}
      </span>
    );
  }
  return (
    <span className="flex items-center gap-bw-2 whitespace-nowrap rounded-bw-pill bg-zinc-100 px-bw-3 py-bw-1 text-bw-sm text-zinc-700">
      <span className="max-w-[12rem] truncate">{file.filename}</span>
      {remove}
    </span>
  );
}

/** A page on its way up: the picked photo, dimmed under a spinner, or its
 *  name when there is nothing to draw (a PDF, or HEIC outside Safari). */
function UploadingTile({ tile, onCancel }: { tile: Pending; onCancel: () => void }): ReactElement {
  const [broken, setBroken] = useState(false);
  const spinner = (
    <span
      aria-hidden="true"
      className="h-5 w-5 animate-spin rounded-full border-2 border-zinc-300 border-t-bite"
    />
  );
  const cancel = (
    <button
      type="button"
      aria-label={`Cancel ${tile.name}`}
      onClick={onCancel}
      className={
        tile.preview && !broken
          ? // A 20px circle, with a hit area big enough for a thumb.
            'absolute -right-bw-1 -top-bw-1 flex h-5 w-5 items-center justify-center rounded-full bg-zinc-700 text-bw-xs leading-none text-white before:absolute before:-inset-bw-2 hover:bg-zinc-900'
          : 'text-zinc-400 hover:text-zinc-700'
      }
    >
      ×
    </button>
  );

  if (tile.preview && !broken) {
    return (
      <span role="status" aria-label={`Uploading ${tile.name}`} className="relative block">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob: URL, nothing to optimize */}
        <img
          src={tile.preview}
          alt=""
          decoding="async"
          onError={() => setBroken(true)}
          className="h-16 w-16 rounded-bw-md border border-zinc-200 object-cover opacity-40"
        />
        <span className="absolute inset-0 flex items-center justify-center">{spinner}</span>
        {cancel}
      </span>
    );
  }
  return (
    <span
      role="status"
      aria-label={`Uploading ${tile.name}`}
      className="flex items-center gap-bw-2 whitespace-nowrap rounded-bw-pill bg-zinc-100 px-bw-3 py-bw-1 text-bw-sm text-zinc-500"
    >
      {spinner}
      <span className="max-w-[12rem] truncate">{tile.name}</span>
      {cancel}
    </span>
  );
}
