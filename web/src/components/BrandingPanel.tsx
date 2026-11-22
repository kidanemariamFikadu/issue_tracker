import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import { DEFAULT_PRODUCT_NAME, useBranding, type Branding } from '../lib/branding';
import { Alert, Button, Card, Field, inputClass } from './ui';
import { BrandMark } from '../layout/AppLayout';

const MAX_BYTES = 2 * 1024 * 1024;

/** Admin screen for the sidebar's product name and logo. */
export function BrandingPanel() {
  const queryClient = useQueryClient();
  const branding = useBranding();
  const current = branding.data;

  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const name = draft ?? current?.productName ?? DEFAULT_PRODUCT_NAME;
  const trimmed = name.trim();

  const done = (message: string) => (next: Branding) => {
    queryClient.setQueryData(['branding'], next);
    void queryClient.invalidateQueries({ queryKey: ['branding'] });
    setError(null);
    setStatus(message);
  };
  const fail = (fallback: string) => (caught: unknown) => {
    setStatus(null);
    setError(caught instanceof ApiError ? caught.message : fallback);
  };

  const saveName = useMutation({
    mutationFn: () => api.put<Branding>('/admin/branding', { productName: trimmed }),
    onSuccess: (next) => {
      setDraft(null);
      done('Product name saved.')(next);
    },
    onError: fail('Could not save the product name.'),
  });

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('photo', file);
      return api.upload<Branding>('/admin/branding/logo', form);
    },
    onSuccess: done('Logo updated.'),
    onError: fail('That logo could not be uploaded.'),
  });

  const remove = useMutation({
    mutationFn: () => api.delete<Branding>('/admin/branding/logo'),
    onSuccess: done('Logo removed.'),
    onError: fail('Could not remove the logo.'),
  });

  const preview: Branding = {
    productName: trimmed || DEFAULT_PRODUCT_NAME,
    hasLogo: current?.hasLogo ?? false,
    version: current?.version ?? 0,
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div aria-live="polite">{status && <Alert tone="success">{status}</Alert>}</div>
      {error && <Alert tone="error">{error}</Alert>}

      <Card title="Product name">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setStatus(null);
            setError(null);
            saveName.mutate();
          }}
          className="flex flex-wrap items-end gap-2"
        >
          <div className="min-w-[14rem] flex-1">
            <Field label="Name shown in the sidebar" hint="1 to 40 characters.">
              <input
                className={inputClass}
                value={name}
                onChange={(event) => setDraft(event.target.value)}
                maxLength={40}
                required
              />
            </Field>
          </div>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={
              saveName.isPending || trimmed.length === 0 || trimmed === current?.productName
            }
          >
            {saveName.isPending ? 'Saving…' : 'Save'}
          </Button>
        </form>
      </Card>

      <Card title="Logo">
        <div className="flex flex-wrap items-center gap-5">
          <BrandMark branding={preview} className="!h-20 !w-20 !rounded-[18px] !text-xl" />

          <div className="min-w-0 flex-1">
            <p className="text-sm text-slate-600">
              PNG, JPG, WebP or GIF, up to 2 MB. A square image about 128 px works best. SVG is not
              accepted.
            </p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <label
                className={`inline-flex cursor-pointer items-center rounded-full border border-[#E3E8EB] bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-slate-900 focus-within:ring-offset-1 ${
                  upload.isPending ? 'pointer-events-none opacity-50' : ''
                }`}
              >
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  className="sr-only"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (!file) return;
                    setStatus(null);
                    if (file.size > MAX_BYTES) {
                      setError('That image is larger than 2 MB. Choose a smaller one.');
                      return;
                    }
                    setError(null);
                    upload.mutate(file);
                  }}
                />
                {upload.isPending ? 'Uploading…' : 'Upload logo'}
              </label>

              {current?.hasLogo && (
                <Button
                  size="sm"
                  variant="danger"
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm('Remove the logo? The "IT" mark will be shown instead.')) {
                      setStatus(null);
                      setError(null);
                      remove.mutate();
                    }
                  }}
                >
                  {remove.isPending ? 'Removing…' : 'Remove logo'}
                </Button>
              )}
            </div>
          </div>
        </div>
      </Card>

      <Card title="Preview">
        <p className="mb-3 text-sm text-slate-500">
          How the brand row looks in the sidebar. The name updates as you type; save to apply it.
        </p>
        <div className="w-64 max-w-full rounded-xl border border-[#E3E8EB] bg-white px-4 py-3">
          <div className="flex min-w-0 items-center gap-2.5 font-bold tracking-tight">
            <BrandMark branding={preview} />
            <span className="min-w-0 truncate">{preview.productName}</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
