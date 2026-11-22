import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../lib/api';
import {
  DEFAULT_PRIMARY,
  DEFAULT_PRODUCT_NAME,
  DEFAULT_SECONDARY,
  applyBrandColors,
  colorHint,
  deriveBrandVars,
  logoUrl,
  normaliseHex,
  useBranding,
  type Branding,
} from '../lib/branding';
import { readLogoPixels } from '../lib/logo-pixels';
import { suggestColors } from '../lib/palette';
import { Alert, Button, Card, Field, inputClass } from './ui';
import { BrandMark } from '../layout/AppLayout';

const MAX_BYTES = 2 * 1024 * 1024;

type ColorErrors = { primaryColor?: string; secondaryColor?: string };

/** The server answers 422 with details.fieldErrors; an array of {field,message} is also tolerated. */
function colorErrorsFrom(caught: unknown): ColorErrors {
  if (!(caught instanceof ApiError)) return {};
  const details = caught.details as { fieldErrors?: ColorErrors } | undefined;
  if (details && !Array.isArray(details) && details.fieldErrors) {
    return {
      primaryColor: details.fieldErrors.primaryColor,
      secondaryColor: details.fieldErrors.secondaryColor,
    };
  }
  const flat = caught.fieldErrors;
  return { primaryColor: flat.primaryColor, secondaryColor: flat.secondaryColor };
}

/** A native colour picker and a hex box, kept in sync. */
function ColorField({
  label,
  hint,
  value,
  onChange,
  error,
}: {
  label: string;
  hint: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
}) {
  const normal = normaliseHex(value);
  return (
    <Field label={label} hint={hint} error={error}>
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={normal ?? '#000000'}
          onChange={(event) => onChange(event.target.value)}
          className="h-10 w-12 shrink-0 cursor-pointer rounded-xl border border-[#E3E8EB] bg-white p-1"
        />
        <input
          className={`${inputClass} font-mono`}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={7}
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={error ? true : undefined}
        />
      </div>
    </Field>
  );
}

/** Admin screen for the sidebar's product name, logo and brand colours. */
export function BrandingPanel() {
  const queryClient = useQueryClient();
  const branding = useBranding();
  const current = branding.data;

  const [draft, setDraft] = useState<string | null>(null);
  const [primaryDraft, setPrimaryDraft] = useState<string | null>(null);
  const [secondaryDraft, setSecondaryDraft] = useState<string | null>(null);
  const [colorErrors, setColorErrors] = useState<ColorErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // The file just chosen (kept after upload: it is the same image as the saved logo).
  const [chosenFile, setChosenFile] = useState<File | null>(null);
  const [suggestion, setSuggestion] = useState<{ primary: string; secondary: string } | null>(null);
  const [suggestNote, setSuggestNote] = useState<string | null>(null);
  const [suggesting, setSuggesting] = useState(false);

  const savedPrimary = current?.primaryColor ?? DEFAULT_PRIMARY;
  const savedSecondary = current?.secondaryColor ?? DEFAULT_SECONDARY;
  const name = draft ?? current?.productName ?? DEFAULT_PRODUCT_NAME;
  const trimmed = name.trim();
  const primaryText = primaryDraft ?? savedPrimary;
  const secondaryText = secondaryDraft ?? savedSecondary;
  const primaryHex = normaliseHex(primaryText);
  const secondaryHex = normaliseHex(secondaryText);
  const primaryHint = colorHint('primary', primaryText);
  const secondaryHint = colorHint('secondary', secondaryText);

  const nameChanged = trimmed !== current?.productName;
  const primaryChanged = primaryHex !== null && primaryHex !== savedPrimary;
  const secondaryChanged = secondaryHex !== null && secondaryHex !== savedSecondary;
  const dirty = nameChanged || primaryChanged || secondaryChanged;

  // Show unsaved colours across the whole app while editing, and put the saved
  // ones back on unmount so leaving the tab never strands an unsaved colour.
  const saved = useRef({ primaryColor: savedPrimary, secondaryColor: savedSecondary });
  saved.current = { primaryColor: savedPrimary, secondaryColor: savedSecondary };
  useEffect(() => {
    applyBrandColors({
      primaryColor: primaryHex && !primaryHint ? primaryHex : savedPrimary,
      secondaryColor: secondaryHex && !secondaryHint ? secondaryHex : savedSecondary,
    });
  }, [primaryHex, secondaryHex, primaryHint, secondaryHint, savedPrimary, savedSecondary]);
  useEffect(() => () => applyBrandColors(saved.current), []);

  /** Work out a suggestion; it only ever offers, never applies or saves. */
  const suggest = async (source: Blob | string) => {
    setSuggesting(true);
    setSuggestion(null);
    setSuggestNote(null);
    const pixels = await readLogoPixels(source);
    const result = pixels ? suggestColors(pixels) : null;
    setSuggesting(false);
    if (!pixels) {
      setSuggestNote('The colours could not be read from this logo. Pick your own instead.');
    } else if (!result) {
      setSuggestNote(
        'This logo has no distinctive colour (it is black, white or grey), so keep the current colours or pick your own.',
      );
    } else {
      setSuggestion(result);
    }
  };
  const logoSource: Blob | string | null =
    chosenFile ?? (current?.hasLogo ? logoUrl(current.version) : null);

  const useSuggestion = () => {
    if (!suggestion) return;
    setPrimaryDraft(suggestion.primary);
    setSecondaryDraft(suggestion.secondary);
    setColorErrors({});
    setStatus(null);
    setSuggestion(null);
  };

  const discard = () => {
    setDraft(null);
    setPrimaryDraft(null);
    setSecondaryDraft(null);
    setColorErrors({});
    setError(null);
    setStatus(null);
  };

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

  const save = useMutation({
    mutationFn: () =>
      api.put<Branding>('/admin/branding', {
        ...(nameChanged ? { productName: trimmed } : {}),
        ...(primaryChanged ? { primaryColor: primaryHex } : {}),
        ...(secondaryChanged ? { secondaryColor: secondaryHex } : {}),
      }),
    onSuccess: (next) => {
      setDraft(null);
      setPrimaryDraft(null);
      setSecondaryDraft(null);
      setColorErrors({});
      done('Branding saved.')(next);
    },
    onError: (caught) => {
      const fields = colorErrorsFrom(caught);
      setColorErrors(fields);
      if (fields.primaryColor || fields.secondaryColor) {
        setStatus(null);
        setError(null);
      } else {
        fail('Could not save the branding.')(caught);
      }
    },
  });

  const resetColors = useMutation({
    mutationFn: () =>
      api.put<Branding>('/admin/branding', { primaryColor: null, secondaryColor: null }),
    onSuccess: (next) => {
      setPrimaryDraft(null);
      setSecondaryDraft(null);
      setColorErrors({});
      done('Colours reset to the defaults.')(next);
    },
    onError: fail('Could not reset the colours.'),
  });

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('photo', file);
      return api.upload<Branding>('/admin/branding/logo', form);
    },
    onSuccess: (next, file) => {
      done('Logo updated.')(next);
      void suggest(file);
    },
    onError: fail('That logo could not be uploaded.'),
  });

  const remove = useMutation({
    mutationFn: () => api.delete<Branding>('/admin/branding/logo'),
    onSuccess: (next) => {
      setChosenFile(null);
      setSuggestion(null);
      setSuggestNote(null);
      done('Logo removed.')(next);
    },
    onError: fail('Could not remove the logo.'),
  });

  const preview: Branding = {
    productName: trimmed || DEFAULT_PRODUCT_NAME,
    hasLogo: current?.hasLogo ?? false,
    version: current?.version ?? 0,
    primaryColor: primaryHex ?? savedPrimary,
    secondaryColor: secondaryHex ?? savedSecondary,
    customColors: current?.customColors ?? false,
  };
  // The preview carries its own variables, so it follows the unsaved values even
  // when one of them is unreadable and is therefore not applied to the app.
  const previewVars = deriveBrandVars(preview) as CSSProperties;

  return (
    <div className="max-w-3xl space-y-5">
      <div aria-live="polite">{status && <Alert tone="success">{status}</Alert>}</div>
      {error && <Alert tone="error">{error}</Alert>}
      <div aria-live="polite">
        {suggestion && (
          <Alert tone="info">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <span className="font-medium">Colours picked from your logo:</span>
              {[
                ['Primary', suggestion.primary],
                ['Secondary', suggestion.secondary],
              ].map(([label, value]) => (
                <span key={label} className="inline-flex items-center gap-1.5">
                  <span
                    role="img"
                    aria-label={`${label} colour ${value}`}
                    className="inline-block h-5 w-5 rounded border border-slate-300"
                    style={{ backgroundColor: value }}
                  />
                  <span>
                    {label} <span className="font-mono">{value}</span>
                  </span>
                </span>
              ))}
              <span className="flex gap-2">
                <Button size="sm" variant="primary" onClick={useSuggestion}>
                  Use these colours
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setSuggestion(null)}>
                  Dismiss
                </Button>
              </span>
            </div>
          </Alert>
        )}
        {suggestNote && <Alert tone="info">{suggestNote}</Alert>}
      </div>

      <Card title="Name and colours">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setStatus(null);
            setError(null);
            setColorErrors({});
            save.mutate();
          }}
          className="space-y-4"
        >
          <Field label="Name shown in the sidebar" hint="1 to 40 characters.">
            <input
              className={inputClass}
              value={name}
              onChange={(event) => setDraft(event.target.value)}
              maxLength={40}
              required
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <ColorField
              label="Primary colour"
              hint="Buttons and the active menu item"
              value={primaryText}
              onChange={(value) => {
                setPrimaryDraft(value);
                setColorErrors((e) => ({ ...e, primaryColor: undefined }));
              }}
              error={primaryHint ?? colorErrors.primaryColor}
            />
            <ColorField
              label="Secondary colour"
              hint="Links and highlights"
              value={secondaryText}
              onChange={(value) => {
                setSecondaryDraft(value);
                setColorErrors((e) => ({ ...e, secondaryColor: undefined }));
              }}
              error={secondaryHint ?? colorErrors.secondaryColor}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={logoSource === null || suggesting}
              onClick={() => {
                if (logoSource !== null) void suggest(logoSource);
              }}
            >
              {suggesting ? 'Reading logo…' : 'Suggest colours from logo'}
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={
                save.isPending ||
                !dirty ||
                trimmed.length === 0 ||
                primaryHex === null ||
                secondaryHex === null ||
                primaryHint !== null ||
                secondaryHint !== null
              }
            >
              {save.isPending ? 'Saving…' : 'Save'}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!dirty || save.isPending}
              onClick={discard}
            >
              Discard
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={
                resetColors.isPending ||
                !(current?.customColors || primaryDraft !== null || secondaryDraft !== null)
              }
              onClick={() => {
                setStatus(null);
                setError(null);
                resetColors.mutate();
              }}
            >
              {resetColors.isPending ? 'Resetting…' : 'Reset colours to default'}
            </Button>
          </div>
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
                className={`inline-flex cursor-pointer items-center rounded-full border border-[#E3E8EB] bg-white px-4 py-2 text-sm font-medium text-slate-700 transition hover:border-slate-300 hover:bg-slate-50 focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-1 ${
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
                    setSuggestion(null);
                    setSuggestNote(null);
                    setChosenFile(file);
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
          How the brand looks. It updates as you edit; save to apply it for everyone.
        </p>
        <div
          className="space-y-4 rounded-xl border border-[#E3E8EB] bg-white px-4 py-4"
          style={previewVars}
        >
          <div className="flex min-w-0 items-center gap-2.5 font-bold tracking-tight">
            <BrandMark branding={preview} />
            <span className="min-w-0 truncate">{preview.productName}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center rounded-full bg-primary px-4 py-2 text-sm font-medium text-primary-fg">
              Sample button
            </span>
            <span className="text-sm font-semibold text-secondary underline">A sample link</span>
            <span className="rounded-full bg-secondary-soft px-2.5 py-0.5 text-xs font-medium text-secondary">
              Highlight
            </span>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-medium text-emerald-800">
              Resolved
            </span>
          </div>
        </div>
      </Card>
    </div>
  );
}
