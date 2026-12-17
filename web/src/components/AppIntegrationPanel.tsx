import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { ApiError, api } from '../lib/api';
import { WebhookDeliveries } from './WebhookDeliveries';
import { Alert, Button, Card, EmptyState, Field, Spinner, inputClass } from './ui';

type Integration = {
  id: number;
  applicationId: number;
  publicKey: string;
  allowedOrigins: string[];
  webhookUrl: string | null;
  enabled: boolean;
  previousSecretExpiresAt: string | null;
  createdAt: string;
  updatedAt: string;
};

type SecretResponse = { integration: Integration; secretKey: string; notice: string };
type DeleteResponse =
  | { integration: Integration; disabledInsteadOfDeleted: true; externalReporters: number }
  | undefined;
type FormValues = { allowedOrigins: string[]; webhookUrl: string | null };

const parseOrigins = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

const errorMessage = (caught: unknown) =>
  caught instanceof ApiError ? caught.message : 'That change did not go through.';

function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard can be blocked (insecure origin, permissions); the value stays selectable.
      setCopied(false);
    }
  };

  return (
    <Button type="button" size="sm" onClick={copy}>
      {copied ? 'Copied' : label}
    </Button>
  );
}

/**
 * FR-12.1 - registers one application for the embedded reporting module and
 * manages its keys, allowed origins and webhook.
 */
export function AppIntegrationPanel({
  application,
}: {
  application: { id: number; name: string };
}) {
  const queryClient = useQueryClient();
  const queryKey = ['integration', application.id];
  const path = `/admin/applications/${application.id}/integration`;

  const [error, setError] = useState<string | null>(null);
  // FR-12.1 - held in component state only; the server cannot show it again.
  const [secret, setSecret] = useState<{ secretKey: string; notice: string } | null>(null);
  const [disabledCount, setDisabledCount] = useState<number | null>(null);

  const integrationQuery = useQuery({
    queryKey,
    queryFn: () => api.get<{ integration: Integration | null }>(path),
  });

  const onSettled = () => queryClient.invalidateQueries({ queryKey });
  const onError = (caught: unknown) => setError(errorMessage(caught));

  const register = useMutation({
    mutationFn: (values: FormValues) => api.post<SecretResponse>(path, values),
    onSuccess: (result) => {
      setError(null);
      setDisabledCount(null);
      setSecret({ secretKey: result.secretKey, notice: result.notice });
    },
    onError,
    onSettled,
  });

  const save = useMutation({
    mutationFn: (values: FormValues) => api.patch<{ integration: Integration }>(path, values),
    onSuccess: () => setError(null),
    onError,
    onSettled,
  });

  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.patch<{ integration: Integration }>(path, { enabled }),
    onSuccess: () => setError(null),
    onError,
    onSettled,
  });

  const rotate = useMutation({
    mutationFn: () => api.post<SecretResponse>(`${path}/rotate-secret`),
    onSuccess: (result) => {
      setError(null);
      setSecret({ secretKey: result.secretKey, notice: result.notice });
    },
    onError,
    onSettled,
  });

  const remove = useMutation({
    mutationFn: () => api.delete<DeleteResponse>(path),
    onSuccess: (result) => {
      setError(null);
      setSecret(null);
      // FR-12.1 - with external reporters the registration is kept (disabled) so their issues stay attributable.
      setDisabledCount(result?.disabledInsteadOfDeleted ? result.externalReporters : null);
    },
    onError,
    onSettled,
  });

  const integration = integrationQuery.data?.integration ?? null;

  let body;
  if (integrationQuery.isLoading) {
    body = <Spinner label="Loading integration" />;
  } else if (integrationQuery.isError) {
    body = <Alert tone="error">{errorMessage(integrationQuery.error)}</Alert>;
  } else if (!integration) {
    body = (
      <div className="space-y-4">
        <EmptyState title="This app is not registered">
          Register it to let its users report issues from inside the app through an embedded
          module. You will get a public key and a one-time secret key.
        </EmptyState>
        <IntegrationForm
          submitLabel="Register this app"
          pendingLabel="Registering…"
          pending={register.isPending}
          initial={{ allowedOrigins: [], webhookUrl: null }}
          onSubmit={(values) => register.mutate(values)}
        />
      </div>
    );
  } else {
    const expiresAt = integration.previousSecretExpiresAt
      ? new Date(integration.previousSecretExpiresAt)
      : null;

    body = (
      <div className="space-y-4">
        {expiresAt && expiresAt.getTime() > Date.now() && (
          <Alert tone="info">
            The previous secret keeps working until {format(expiresAt, 'PPp')}. Switch your backend
            to the new secret before then.
          </Alert>
        )}

        <Field
          label="Public key"
          hint="Safe to put in a web page or mobile app. It is not the secret."
        >
          <div className="flex items-center gap-2">
            <input
              readOnly
              className={`${inputClass} font-mono`}
              value={integration.publicKey}
              onFocus={(event) => event.target.select()}
            />
            <CopyButton value={integration.publicKey} />
          </div>
        </Field>

        {/* Keyed on updatedAt so the form re-syncs with whatever the server saved. */}
        <IntegrationForm
          key={integration.updatedAt}
          submitLabel="Save"
          pendingLabel="Saving…"
          pending={save.isPending}
          initial={integration}
          requireChange
          onSubmit={(values) => save.mutate(values)}
        />

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E3E8EB] pt-4">
          <div>
            <p className="text-sm font-medium text-slate-800">
              Module is {integration.enabled ? 'enabled' : 'disabled'}
            </p>
            <p className="text-xs text-slate-500">
              A disabled module stops accepting reports but keeps its keys.
            </p>
          </div>
          <Button
            size="sm"
            disabled={toggle.isPending}
            onClick={() => toggle.mutate(!integration.enabled)}
          >
            {integration.enabled ? 'Disable' : 'Enable'}
          </Button>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-[#E3E8EB] pt-4">
          <Button
            size="sm"
            disabled={rotate.isPending}
            onClick={() => {
              if (
                window.confirm(
                  'Rotate the secret? The new secret is shown once. Update your backend before the old one expires.',
                )
              ) {
                rotate.mutate();
              }
            }}
          >
            {rotate.isPending ? 'Rotating…' : 'Rotate secret'}
          </Button>
          <Button
            size="sm"
            variant="danger"
            disabled={remove.isPending}
            onClick={() => {
              if (
                window.confirm(
                  `Stop the reporting module for ${application.name}? Embedded copies will stop working.`,
                )
              ) {
                remove.mutate();
              }
            }}
          >
            {remove.isPending ? 'Stopping…' : 'Stop the module for this app'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Card title={`Embedded reporting module: ${application.name}`}>
      <div className="space-y-4">
        {error && <Alert tone="error">{error}</Alert>}

        {disabledCount !== null && (
          <Alert tone="info" title="Disabled, not removed">
            This app has {disabledCount} external reporter{disabledCount === 1 ? '' : 's'}, so the
            registration was disabled rather than removed. Their issues stay linked to it.
          </Alert>
        )}

        {secret && (
          <Alert tone="warning" title="Copy your secret key now">
            <p className="mt-1">{secret.notice}</p>
            <p className="mt-1">
              This is the only time it is shown. It cannot be retrieved later; if you lose it,
              rotate the secret to get a new one.
            </p>
            <div className="mt-2 flex items-center gap-2">
              <input
                readOnly
                className={`${inputClass} font-mono`}
                value={secret.secretKey}
                onFocus={(event) => event.target.select()}
                aria-label="Secret key"
              />
              <CopyButton value={secret.secretKey} label="Copy secret" />
            </div>
            <div className="mt-2">
              <Button size="sm" onClick={() => setSecret(null)}>
                I have saved it
              </Button>
            </div>
          </Alert>
        )}

        <Alert tone="warning" title="Keep the secret on your backend">
          The secret belongs on the app&apos;s backend only. Never ship it in a web page or a
          mobile app.
        </Alert>

        {body}

        {/* FR-12.10 - what was sent to the app's webhook, and what failed. */}
        <WebhookDeliveries applicationId={application.id} />
      </div>
    </Card>
  );
}

function IntegrationForm({
  initial,
  submitLabel,
  pendingLabel,
  pending,
  requireChange,
  onSubmit,
}: {
  initial: FormValues;
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  requireChange?: boolean;
  onSubmit: (values: FormValues) => void;
}) {
  const [origins, setOrigins] = useState(initial.allowedOrigins.join('\n'));
  const [webhookUrl, setWebhookUrl] = useState(initial.webhookUrl ?? '');
  const parsed = parseOrigins(origins);

  const dirty =
    parsed.join('\n') !== initial.allowedOrigins.join('\n') ||
    webhookUrl.trim() !== (initial.webhookUrl ?? '');

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit({ allowedOrigins: parsed, webhookUrl: webhookUrl.trim() || null });
      }}
    >
      <Field
        label="Allowed origins"
        required
        hint="One per line, for example https://app.example.com. This list controls which sites may embed the module."
      >
        <textarea
          className={`${inputClass} font-mono`}
          rows={4}
          placeholder="https://app.example.com"
          value={origins}
          onChange={(event) => setOrigins(event.target.value)}
        />
      </Field>
      <Field label="Webhook URL" hint="Optional. Notified when a reported issue changes.">
        <input
          type="url"
          className={inputClass}
          placeholder="https://app.example.com/hooks/issues"
          value={webhookUrl}
          onChange={(event) => setWebhookUrl(event.target.value)}
        />
      </Field>
      <Button
        type="submit"
        variant="primary"
        size={requireChange ? 'sm' : 'md'}
        disabled={pending || parsed.length === 0 || (requireChange && !dirty)}
      >
        {pending ? pendingLabel : submitLabel}
      </Button>
    </form>
  );
}
