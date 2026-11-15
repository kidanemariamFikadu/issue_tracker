import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format, formatDistanceToNow } from 'date-fns';
import { ApiError, api } from '../lib/api';
import { useAuth } from '../auth/AuthContext';
import { Alert, Button, EmptyState, Spinner, inputClass } from './ui';
import { AttachmentPicker } from './AttachmentPicker';
import { AttachmentList } from './AttachmentList';
import type { Comment } from '../lib/types';

/** FR-3.1 .. FR-3.4 - the comment thread, in chronological order. */
export function CommentThread({
  issueId,
  /** FR-3.6 - only a module-filed issue has a reporter who could read a comment. */
  isModuleFiled = false,
}: {
  issueId: string;
  isModuleFiled?: boolean;
}) {
  const { can, session } = useAuth();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [showFiles, setShowFiles] = useState(false);
  // FR-3.6 - staff comments are internal unless this is ticked.
  const [visibleToReporter, setVisibleToReporter] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const comments = useQuery({
    queryKey: ['issues', issueId, 'comments'],
    queryFn: () => api.get<{ data: Comment[] }>(`/issues/${issueId}/comments`),
  });

  const invalidate = async () => {
    await queryClient.invalidateQueries({ queryKey: ['issues', issueId] });
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };

  const post = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      form.set('comment', draft.trim());
      if (isModuleFiled) form.set('visibleToReporter', String(visibleToReporter));
      files.forEach((file) => form.append('attachments', file));
      return api.upload<Comment>(`/issues/${issueId}/comments`, form);
    },
    onSuccess: async () => {
      setDraft('');
      setFiles([]);
      setVisibleToReporter(false);
      setShowFiles(false);
      setError(null);
      await invalidate();
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'Could not post that comment.'),
  });

  const edit = useMutation({
    mutationFn: (id: string) => api.patch<Comment>(`/comments/${id}`, { comment: editDraft.trim() }),
    onSuccess: async () => {
      setEditingId(null);
      setEditDraft('');
      await invalidate();
    },
    onError: (caught) =>
      setError(caught instanceof ApiError ? caught.message : 'Could not save that edit.'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete<void>(`/comments/${id}`),
    onSuccess: invalidate,
  });

  const items = comments.data?.data ?? [];

  return (
    <div className="space-y-4">
      {comments.isLoading ? (
        <Spinner label="Loading comments" />
      ) : items.length === 0 ? (
        <EmptyState title="No comments yet">
          Add what you know — reproduction notes, logs, or a question.
        </EmptyState>
      ) : (
        <ol className="space-y-4">
          {items.map((comment) => (
            <li key={comment.id} className="flex gap-3">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700">
                {(comment.author?.name ?? comment.externalReporter?.name ?? '?')
                  .split(/\s+/)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase() ?? '')
                  .join('')}
              </span>

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-sm font-medium text-slate-900">{comment.author?.name ?? comment.externalReporter?.name ?? 'Unknown'}</span>
                  <time
                    className="text-xs text-slate-500"
                    dateTime={comment.createdAt}
                    title={format(new Date(comment.createdAt), 'd MMM yyyy, HH:mm')}
                  >
                    {formatDistanceToNow(new Date(comment.createdAt), { addSuffix: true })}
                  </time>
                  {/* FR-3.4 - an edited comment shows an "edited" label. */}
                  {comment.editedAt && (
                    <span className="text-xs italic text-slate-400">edited</span>
                  )}
                  {/*
                    FR-3.6 - on a module-filed issue, say plainly whether the
                    reporter can read this. Getting that wrong is the one
                    mistake here that reaches a customer.
                  */}
                  {isModuleFiled &&
                    !comment.removed &&
                    (comment.fromExternalReporter ? (
                      <span className="rounded bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-700">
                        from the reporter
                      </span>
                    ) : comment.visibleToReporter ? (
                      <span className="rounded bg-emerald-50 px-1.5 py-0.5 text-xs font-medium text-emerald-700">
                        reporter can see this
                      </span>
                    ) : (
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                        internal
                      </span>
                    ))}
                </div>

                {comment.removed ? (
                  <p className="mt-1 text-sm italic text-slate-400">Comment removed</p>
                ) : editingId === comment.id ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      edit.mutate(comment.id);
                    }}
                    className="mt-2 space-y-2"
                  >
                    <textarea
                      className={inputClass}
                      rows={3}
                      value={editDraft}
                      onChange={(event) => setEditDraft(event.target.value)}
                      minLength={3}
                      required
                    />
                    <div className="flex gap-2">
                      <Button
                        type="submit"
                        size="sm"
                        variant="primary"
                        disabled={edit.isPending || editDraft.trim().length < 3}
                      >
                        Save
                      </Button>
                      <Button type="button" size="sm" onClick={() => setEditingId(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                ) : (
                  <>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
                      {comment.comment}
                    </p>
                    {comment.attachments.length > 0 && (
                      <div className="mt-2">
                        <AttachmentList attachments={comment.attachments} scope="comment" />
                      </div>
                    )}
                    {comment.canEdit && (
                      <div className="mt-1.5 flex gap-3 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingId(comment.id);
                            setEditDraft(comment.comment ?? '');
                          }}
                          className="font-medium text-slate-500 hover:text-slate-800 hover:underline"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (window.confirm('Remove this comment from the thread?')) {
                              remove.mutate(comment.id);
                            }
                          }}
                          className="font-medium text-slate-500 hover:text-red-700 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}

      {/* FR-3.1 - any user who can view an issue can comment. */}
      {can('issue.comment') && session && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            post.mutate();
          }}
          className="space-y-2 border-t border-slate-100 pt-4"
        >
          {error && <Alert tone="error">{error}</Alert>}

          <textarea
            className={inputClass}
            rows={3}
            placeholder="Add a comment…"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            minLength={3}
          />

          {showFiles && <AttachmentPicker files={files} onChange={setFiles} label="Attach files" />}

          <div className="flex items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setShowFiles((v) => !v)}
                className="text-xs font-medium text-slate-500 hover:text-slate-800 hover:underline"
              >
                {showFiles ? 'Hide attachments' : 'Attach files'}
              </button>

              {/* FR-3.6 - internal by default; this is what reaches the reporter. */}
              {isModuleFiled && (
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
                  <input
                    type="checkbox"
                    className="h-3.5 w-3.5 rounded border-slate-300"
                    checked={visibleToReporter}
                    onChange={(event) => setVisibleToReporter(event.target.checked)}
                  />
                  Send to the reporter
                </label>
              )}
            </div>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={post.isPending || draft.trim().length < 3}
            >
              {post.isPending ? 'Posting…' : 'Comment'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
